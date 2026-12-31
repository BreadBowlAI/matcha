import { type Downloaded, type Runner, type RunnerHost, type Secret, toHideOf } from '@matcha/core';
import { MOST_BYTES } from '@matcha/protocol';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PAPER, REPORT } from './file-pages.ts';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: files in both directions, and pictures. */
export function filesContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} carries files`, () => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const key = 'kX7pQ2mN9rT4vW8zB3cD';
    /** The same letters, so in letters of one width it is just as long. */
    const other = [...key].reverse().join('');
    const vault: Secret[] = [
      { name: 'shop-key', kind: 'api_key', sites: ['shop.test'], value: key },
      { name: 'other-key', kind: 'api_key', sites: ['shop.test'], value: other },
    ];
    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `files-${++count}`, settings: {} },
          secrets: async () => vault,
          toHide: async () => vault.flatMap(toHideOf),
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    /** Opens a page, and `ref` finds something in it by its name. */
    const visit = async (runner: Runner, path = '/files') => {
      const { tab, lines } = await runner.open(site.origin + path);
      const page = lines.join('\n');
      const ref = (label: string) => {
        const found = new RegExp(`"${label}"[^|\\n]*?\\[((?:f\\d+)?e\\d+)\\]`).exec(page)?.[1];
        if (!found) throw new Error(`No ref for ${label} in:\n${page}`);
        return found;
      };
      return { tab, page, ref };
    };
    const most = MOST_BYTES;
    const said = ({ files }: Downloaded) =>
      files.map(({ name, data }) => [name, Buffer.from(data, 'base64').toString()]);
    const why = ({ problems }: Downloaded) => problems.map(({ problem }) => problem).join('\n');

    describe('from a page', () => {
      it('gets what a link gives, and what it only shows', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const report = await runner.download(tab, { ref: ref('Report'), most });
        expect(report).toMatchObject({ problems: [], notices: [] });
        expect(said(report)).toEqual([['report.csv', REPORT]]);
        for (const label of ['Paper', 'Paper in a new tab']) {
          const paper = await runner.download(tab, { ref: ref(label), most });
          expect(said(paper)).toEqual([['paper 1.pdf', PAPER]]);
        }
        // All of that leaves the page alone.
        const seen = await runner.look(tab);
        expect(seen).toMatchObject({ url: `${site.origin}/files`, status: 200, notices: [] });
        expect(await runner.tabs()).toHaveLength(1);
        const { html } = await runner.html(tab, ref('Paper in a new tab'));
        expect(html).toContain('target="_blank"');
      });

      it('gets what a button opens in a new tab, or makes by itself', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const get = async (label: string) => runner.download(tab, { ref: ref(label), most });
        expect(said(await get('Open paper'))).toEqual([['paper 1.pdf', PAPER]]);
        expect(said(await get('Open paper late'))).toEqual([['report.csv', REPORT]]);
        expect(said(await get('Made here'))).toEqual([['made.txt', 'made here']]);
        expect(said(await get('Made in a new tab'))).toEqual([['file.pdf', PAPER]]);
        expect(said(await get('Print'))).toEqual([['printed.pdf', PAPER]]);
        // Two, one a moment after the other.
        expect(said(await get('Both'))).toEqual([
          ['one.txt', 'one'],
          ['two.txt', 'two'],
        ]);
        expect(await runner.tabs()).toHaveLength(1);
        expect((await runner.look(tab)).notices).toEqual([]);
      });

      it('waits for what goes in an empty tab, and not for a tab that has something', async ({
        runner,
      }) => {
        const { tab, ref } = await visit(runner);
        const late = await runner.download(tab, { ref: ref('Open paper much later'), most });
        expect(said(late)).toEqual([['report.csv', REPORT]]);
        const start = Date.now();
        const list = await runner.download(tab, { ref: ref('Open a list'), most });
        expect(list.files).toEqual([]);
        expect(Date.now() - start).toBeLessThan(8_000);
      });

      it('gets what is behind a link in a page inside the page', async ({ runner }) => {
        const { tab, page } = await visit(runner);
        const inner = [...page.matchAll(/"(?:Report|Paper)" \[(f\d+e\d+)\]/g)].map(
          ([, ref]) => ref,
        );
        expect(inner).toHaveLength(2);
        const [report, paper] = inner;
        expect(said(await runner.download(tab, { ref: report, most }))).toEqual([
          ['report.csv', REPORT],
        ]);
        expect(said(await runner.download(tab, { ref: paper, most }))).toEqual([
          ['paper 1.pdf', PAPER],
        ]);
      });

      it('waits for one that takes long to make', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        for (const label of ['Slow link', 'Slow report']) {
          const slow = await runner.download(tab, { ref: ref(label), most });
          expect(said(slow)).toEqual([['slow.csv', REPORT]]);
        }
      });

      it('says what happened when no file came', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const get = async (label: string) => runner.download(tab, { ref: ref(label), most });
        const about = await get('About');
        expect(why(about)).toBe(
          `That leads to a page, not to a file. To go there: matcha click ${tab} ${ref('About')} --env files-${/\d+$/.exec(why(about))?.[0]}`,
        );
        expect(why(await get('Gone'))).toBe('The site answered 404 for that, and gave no file.');
        const nothing = await get('Nothing');
        expect(why(nothing)).toContain(`matcha download ${tab} --seconds 60`);
        expect(nothing.look).toMatchObject({ added: [], gone: [] });
        const menu = await get('Export');
        const [, csv] = /"As CSV" \[(e\d+)\]/.exec(menu.look?.added.join() ?? '') ?? [];
        expect(csv).toBeDefined();
        expect(why(menu)).toContain(`there is more to press now`);
        expect(why(menu)).toContain(`matcha download ${tab} ${csv} --env`);
        // Still on the same page, so everything there still works.
        expect((await runner.look(tab)).url).toBe(`${site.origin}/files`);
        const news = await get('Open news');
        expect(why(news)).toBe('That opened a page, and gave no file.');
        expect(news.look?.lines?.join()).toContain('All about files');
        expect(news.look?.tab).not.toBe(tab);
      });

      it('goes through a list that opens first', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const open = () => runner.download(tab, { ref: ref('Formats'), next: 'As data', most });
        const opened = { files: [], problems: [], notices: [] };
        expect(await open()).toEqual(opened);
        // Pressing it closes that list now, and the next one is still in there.
        expect(await open()).toEqual(opened);
        const found = await runner.find(tab, 'As data', 'click', 0);
        const data = await runner.download(tab, { ref: 'ref' in found ? found.ref : '', most });
        expect(said(data)).toEqual([['data.json', '{"tea":12}']]);
        // What comes next was there from the start, so this has to give a file by itself.
        const report = await runner.download(tab, { ref: ref('Report'), next: 'As data', most });
        expect(said(report)).toEqual([['report.csv', REPORT]]);
      });

      it('keeps a file that nobody asked for, and says so', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        await expect(runner.download(tab, { most })).rejects.toMatchObject({
          code: 'NOT_FOUND',
          next: `look ${tab} --actions`,
        });
        const { notices } = await runner.act(tab, { do: 'click', ref: ref('Report') });
        expect(notices.join()).toContain('The page gave a file: report.csv. To save it: matcha');
        expect(said(await runner.download(tab, { most }))).toEqual([['report.csv', REPORT]]);
        await expect(runner.download(tab, { most })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('gets the file that a tab shows', async ({ runner }) => {
        const { tab, notices } = await runner.open(`${site.origin}/files/paper`);
        expect(notices.join()).toContain('This tab shows a file (application/pdf), and not a page');
        // Not only the first time: whoever looks later has to know it too.
        expect((await runner.look(tab)).notices.join()).toContain(`matcha download ${tab}`);
        expect(said(await runner.download(tab, { most }))).toEqual([['paper 1.pdf', PAPER]]);
        const address = `${site.origin}/files/paper`;
        await expect(runner.glance(address, ['title'])).rejects.toMatchObject({
          code: 'NOT_SUPPORTED',
          next: `download ${address}`,
        });
      });

      it('goes to an address for a file, and stays there when it is a page', async ({ runner }) => {
        for (const path of ['report.csv', 'paper', 'data.json']) {
          const got = await runner.download(`${site.origin}/files/${path}`, { most });
          expect(got.files.map(({ name }) => name)).toEqual([
            path.replace(/^paper$/, 'paper 1.pdf'),
          ]);
        }
        const soon = await runner.download(`${site.origin}/files/soon`, { most });
        expect(said(soon)).toEqual([['report.csv', REPORT]]);
        expect(await runner.tabs()).toEqual([]);
        const about = await runner.download(`${site.origin}/files/about`, { most });
        expect(why(about)).toMatch(/^That is a page, not a file\. It is open in t\d+\.$/);
        expect(about.look?.lines?.join()).toContain('All about files');
        const gone = await runner.download(`${site.origin}/files/gone`, { most });
        expect(why(gone)).toContain('The site answered 404, and gave no file.');
        expect(await runner.tabs()).toHaveLength(2);
        // Someone who opens a file gets to hear how to save it.
        const opened = await runner.open(`${site.origin}/files/report.csv`);
        expect(opened.notices.join()).toContain(`matcha download ${opened.tab}`);
        expect(said(await runner.download(opened.tab, { most }))).toEqual([['report.csv', REPORT]]);
      });

      it('does not wait for long on a page that is never quiet', async ({ runner }) => {
        const get = async (status: number) => {
          const from = Date.now();
          const { files, look } = await runner.download(
            `${site.origin}/files/restless?q=${status}`,
            {
              most,
            },
          );
          expect(files).toEqual([]);
          expect(look?.title).toBe('Restless');
          return Date.now() - from;
        };
        const [page, refused] = await Promise.all([get(200), get(403)]);
        expect(page).toBeLessThan(25_000);
        // One that says no gives no file later either.
        expect(refused).toBeLessThan(page - 5_000);
      });

      it('leaves one that is too big, and carries the rest later', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const big = await runner.download(tab, { ref: ref('Big'), most });
        expect(big.files).toEqual([]);
        expect(why(big)).toBe('big.bin is too big. Matcha carries files up to 50 MB.');
        const full = await runner.download(tab, { ref: ref('Report'), most: 5 });
        expect(full).toMatchObject({ files: [], next: `download ${tab}` });
        expect(said(await runner.download(tab, { most }))).toEqual([['report.csv', REPORT]]);
      });

      it('takes secrets out of what it can read, and keeps the rest here', async ({ runner }) => {
        const text = await runner.download(`${site.origin}/files/keys.txt?q=${key}`, { most });
        expect(said(text)).toEqual([['keys.txt', 'The key is [secret: shop-key].\n']]);
        expect(text.files[0]?.hidden).toEqual(['shop-key']);
        const packed = await runner.download(`${site.origin}/files/keys.bin?q=${key}`, { most });
        expect(packed.files).toEqual([]);
        expect(why(packed)).toContain('keys.bin has a secret in it (shop-key)');
      });
    });

    describe('to a page', () => {
      const file = (name: string, text = 'hello') => ({
        name,
        data: Buffer.from(text).toString('base64'),
      });

      it('gives them by ref or by name, also when the field is hidden', async ({ runner }) => {
        const { tab, ref } = await visit(runner, '/files/give');
        const resume = await runner.upload(tab, ref('Resume'), [file('cv.txt')]);
        expect(resume.added.join()).toContain('cv.txt says hello');
        const again = await runner.upload(tab, 'Resume', [file('cv2.txt', 'again')]);
        expect(again.added.join()).toContain('cv2.txt says again');
        const photos = await runner.upload(tab, 'Photos', [file('a.png', 'A'), file('b.png', 'B')]);
        expect(photos.added.join()).toMatch(/a\.png says A.*b\.png says B/s);
      });

      it('shows which button takes a file, and what is in there', async ({ runner }) => {
        const { tab, page } = await visit(runner, '/files/give');
        expect(page).toMatch(/button "Resume" \[takes a file\] \[e\d+\]$/m);
        expect(page).toContain('button "Whole folder" [takes a folder]');
        const { now, gone } = await runner.upload(tab, 'Resume', [file('cv.txt')]);
        expect(now.join('\n')).toMatch(/button "Resume" \[takes a file\] \[e\d+\]: cv\.txt/);
        expect(gone.join('\n')).toContain('button "Resume"');
        expect((await runner.look(tab)).lines.join('\n')).toContain(': cv.txt');
      });

      it('presses the button for it, and says when that is needed', async ({ runner }) => {
        const { tab, ref } = await visit(runner, '/files/give');
        const pick = ref('Pick a letter');
        const pressed = await runner.act(tab, { do: 'click', ref: pick });
        expect(pressed.notices.join()).toContain(`matcha upload ${tab} ${pick} <file>`);
        const letter = await runner.upload(tab, pick, [file('letter.txt')]);
        expect(letter.added.join()).toContain('letter.txt says hello');
        expect(letter.notices.join()).toContain('asks for .pdf, .docx, and letter.txt is not');
        const named = await runner.upload(tab, 'Pick a letter', [file('letter.pdf')]);
        expect(named).toMatchObject({ notices: [] });
        await expect(
          runner.act(tab, { do: 'type', ref: ref('Resume'), text: 'cv.txt', enter: false }),
        ).rejects.toThrow('It takes a file, so use "upload".');
      });

      it('waits for a page that has to read them first', async ({ runner }) => {
        const { tab } = await visit(runner, '/files/give');
        const paper = await runner.upload(tab, 'Read a paper', [file('paper.txt')]);
        expect(paper.added.join()).toContain('paper.txt says hello');
        // Long after the button was pressed, but just after the page got the file.
        const scan = await runner.upload(tab, 'Open a scan', [file('scan.txt')]);
        expect(scan.added.join()).toContain('scan.txt says hello');
      });

      it('explains why it could not', async ({ runner }) => {
        const { tab, ref } = await visit(runner, '/files/give');
        const give = (place: string, ...names: string[]) =>
          runner.upload(
            tab,
            place,
            names.map((name) => file(name)),
          );
        await expect(give('Cover letter', 'a.pdf')).rejects.toMatchObject({
          code: 'NOT_FOUND',
          message: expect.stringContaining('These take files: "Resume", "Photos"'),
        });
        await expect(give('Resume', 'a.pdf', 'b.pdf')).rejects.toThrow('only one file');
        await expect(give('Whole folder', 'a.pdf')).rejects.toThrow('a whole folder');
        await expect(give(ref('Help'), 'a.pdf')).rejects.toThrow('a link to a page');
        await expect(give(ref('Not for files'), 'a.pdf')).rejects.toThrow('did not ask for a file');
        await expect(
          runner.upload(tab, 'Resume', [file('keys.txt', `my key ${key}`)]),
        ).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
        expect((await runner.look(tab)).lines.join()).not.toContain('says');
      });
    });

    describe('as pictures', () => {
      const sizeOf = (picture: string) => {
        const bytes = Buffer.from(picture, 'base64');
        expect(bytes.toString('latin1', 1, 4)).toBe('PNG');
        return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
      };

      it('shows a tab, or one thing in it', async ({ runner }) => {
        const { tab, ref } = await visit(runner);
        const all = await runner.screenshot(tab);
        expect(all).toMatchObject({ tab, hidden: [], notices: [] });
        expect(sizeOf(all.picture)).toEqual([1280, 800]);
        const [width = 0, height = 0] = sizeOf(
          (await runner.screenshot(tab, ref('Nothing'))).picture,
        );
        expect(width).toBeGreaterThan(20);
        expect(width).toBeLessThan(200);
        expect(height).toBeLessThan(60);
        await expect(runner.screenshot(tab, 'e999')).rejects.toMatchObject({ code: 'REF_STALE' });
      });

      it('says that there are charts, and shows one of them', async ({ runner }) => {
        const { tab } = await visit(runner, '/files/drawings');
        const { notices } = await runner.look(tab);
        expect(notices).toEqual([
          expect.stringMatching(/^There are 3 drawings here, .* t1 d1 --env/),
        ]);
        const shoot = async (name: string) => (await runner.screenshot(tab, name)).picture;
        const [map, chart, plan] = [await shoot('d3'), await shoot('d1'), await shoot('d2')];
        const sizes = [map, chart, plan].map(sizeOf);
        // It draws itself again each time, and nobody wants to see half of it.
        expect((await shoot('d1')) === chart).toBe(true);
        // One can begin in the middle of a row of dots, and then that row is in it too.
        const about = (size: number) => expect.toSatisfy((one) => one === size || one === size + 1);
        expect(sizes).toEqual([
          [250, about(120)],
          [400, about(200)],
          [300, about(160)],
        ]);
        await expect(runner.screenshot(tab, 'd4')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        const { notices: none } = await runner.open(`${site.origin}/files`);
        expect(none).toEqual([]);
      });

      it('covers secrets so that nobody can tell what is there', async ({ runner }) => {
        const shoot = async (text: string) => {
          const { tab } = await visit(runner, `/files/shows?q=${text}`);
          return runner.screenshot(tab);
        };
        const one = await shoot(key);
        expect(one.hidden).toEqual(['shop-key']);
        const two = await shoot(other);
        expect(two.hidden).toEqual(['other-key']);
        expect(sizeOf(one.picture)).toEqual([1280, 800]);
        expect(one.picture === two.picture).toBe(true);
        // Not because they always look the same.
        const [free, plain] = [await shoot(`x${key.slice(1)}`), await shoot(`x${other.slice(1)}`)];
        expect(free.hidden).toEqual([]);
        expect(free.picture === plain.picture).toBe(false);
      });
    });
  });
}
