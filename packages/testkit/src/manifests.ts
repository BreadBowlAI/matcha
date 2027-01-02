import { newMap } from '@matcha/blanks';
import type { Look, Only, Ruling, Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { coloursIn } from './colours.ts';
import { jane } from './people-pages.ts';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: what a manifest hides stays hidden, on every way out. */
export function manifestsContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} follows manifests`, () => {
    let site: TestSite;
    let other: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, other, host] = await Promise.all([startTestSite(), startTestSite(), makeHost()]);
    });
    afterAll(() => Promise.all([site?.close(), other?.close()]));

    const it = test
      .extend('rulings', (): Ruling[] => [
        {
          site: site.host,
          everywhere: [{ hide: 'image' }, { hide: 'email' }, { hide: 'phone' }],
          pages: [],
        },
      ])
      .extend('runner', async ({ rulings }, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `manifests-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => rulings,
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    const secrets = [
      ...[jane.email, encodeURIComponent(jane.email), jane.phone, String(jane.number)],
      ...['555010', '010-0199', '/people/pic/', 'data:image/png'],
    ];
    /** Fails when any of it is in there, however deep. */
    const expectNothing = (data: unknown) => {
      const text = JSON.stringify(data);
      for (const secret of secrets) expect(text).not.toContain(secret);
    };
    const refOf = ({ lines }: Pick<Look, 'lines'>, label: string) =>
      new RegExp(`"${label}[^"]*"[^|\\n]*\\[((?:f\\d+)?e\\d+)\\]`).exec(lines.join('\n'))?.[1] ??
      expect.fail(`No ${label} in:\n${lines.join('\n')}`);
    const open = (runner: Runner, path = '') => runner.open(`${site.origin}/people${path}`);

    describe('in what it reads', () => {
      it('hides it in a page, and says what was there', async ({ runner }) => {
        const look = await open(runner);
        expectNothing(look);
        const page = look.lines.join('\n');
        expect(look.title).toBe('Write to [hidden: email]');
        expect(page).toContain('Jane Doe, ');
        expect(page).toMatch(/call \[hidden: phone\]/);
        // What a picture is about helps, and shows nobody.
        expect(page).toContain('Photo of Jane');
        expect(page).toContain('Order 123456789012 of 2026-12-26');
        expectNothing(await runner.tabs());
        expectNothing(await runner.look(look.tab));
      });

      it('changes nothing without one, or on another site', async ({ runner, rulings }) => {
        const elsewhere = await runner.open(`${other.origin}/people`);
        expect(elsewhere.lines.join('\n')).toContain(jane.email);
        rulings.length = 0;
        const { lines, title } = await open(runner);
        expect(title).toContain(jane.email);
        expect(lines.join('\n')).toContain(jane.phone);
      });

      it('follows one from the moment that it is there', async ({ runner, rulings }) => {
        const [ruling] = rulings.splice(0) as [Ruling];
        const { tab, lines } = await open(runner);
        expect(lines.join('\n')).toContain(jane.email);
        rulings.push(ruling);
        expectNothing(await runner.look(tab));
      });

      it('hides it only on the pages that it says', async ({ runner, rulings }) => {
        const pages = [{ address: '/people', rules: [{ hide: 'email' as const }] }];
        rulings.splice(0, 1, { site: site.host, everywhere: [], pages });
        expect(JSON.stringify(await open(runner))).not.toContain(jane.email);
        expect((await open(runner, '/dialog')).lines.join()).toContain(jane.email);
      });

      it('hides it in the HTML, and in what the page asked for', async ({ runner }) => {
        const look = await open(runner);
        const whole = await runner.html(look.tab, refOf(look, 'Menu'));
        expectNothing(whole);
        const { html } = await runner.html(look.tab, refOf(look, 'Photo of Jane'));
        expect(html).toContain('src="[hidden: image]"');
        await runner.act(look.tab, { do: 'click', ref: refOf(look, 'Load') });
        const requests = await runner.requests(look.tab);
        expectNothing(requests);
        expect(requests.filter(({ url }) => url === '[hidden: image]').length).toBeGreaterThan(2);
        const api = requests.find(({ url }) => url.endsWith('/people/api'));
        const { body } = await runner.requestOf(look.tab, api?.request ?? '');
        expectNothing(body);
        // Still data, and all that is no secret is there.
        expect(JSON.parse(body)).toEqual({
          ...{ name: 'Jane', id: 123456789012, photo: '[hidden: image]' },
          ...{ email: '[hidden: email]', phoneNumber: '[hidden: phone]' },
        });
        // And nobody finds out by looking for it.
        for (const guess of [jane.email, String(jane.number), 'Jane']) {
          const found = await runner.requests(look.tab, guess);
          expect(found.some(({ found }) => found)).toBe(guess === 'Jane');
          expectNothing(found);
        }
        const picture = requests.find(({ url }) => url === '[hidden: image]');
        const letters = await runner
          .requestOf(look.tab, picture?.request ?? '')
          .then(({ body }) => body, String);
        expect(letters).not.toContain('PNG');
      });

      it('hides it from a program too, also when that tries them all', async ({ runner }) => {
        const only: Only = { sites: [site.host], isStrict: true, wrote: 'Nothing about her' };
        const ask = async (only: Only, query = {}) => {
          const fields = { mail: ['email'], call: ['phoneNumber'] };
          const address = `${site.origin}/people/api`;
          return (await runner.get({ address, fields, query, headers: {} }, only)).values;
        };
        const guesses = `${jane.email} ${jane.phone} ${jane.number}`;
        const address = `${site.origin}/people?q=${encodeURIComponent(jane.email)}`;
        const { tab } = await runner.open(address, only);
        await runner.go(tab, address);
        const ref = refOf(await runner.look(tab), 'Mail');
        await runner.act(tab, { do: 'type', ref, text: guesses, enter: false });
        await runner.act(tab, { do: 'type', ref, text: '', enter: false });
        const sent = { method: 'POST' as const, address, headers: {}, fields: {} };
        await runner.send({ ...sent, body: { all: { guesses } } }, {}, only);
        expectNothing(await ask(only, { guesses }));
        expectNothing(await ask(only));
        expectNothing(await runner.look(tab));
        expect(await runner.wait(tab, jane.phone, 0)).toMatchObject({ found: false });
        // What someone gave it is nothing new to them.
        expect(await ask({ ...only, wrote: jane.email })).toEqual({
          ...{ mail: jane.email, call: '[hidden: phone]' },
        });
      });

      it('hides it without a page too', async ({ runner }) => {
        const ask = (path: string) =>
          runner.request({ method: 'GET', url: `${site.origin}${path}`, headers: [] });
        expectNothing(await ask('/people/api'));
        expect((await ask('/people/api')).body).toContain('"name":"Jane"');
        expect((await ask('/people/pic/face')).body).toBe('[hidden: image]');
        const fields = { name: ['name'], mail: ['email'], call: ['phoneNumber'], photo: ['photo'] };
        const get = (fields: Record<string, string[]>) =>
          runner.get({ address: `${site.origin}/people/api`, fields, headers: {} });
        expect((await get(fields)).values).toEqual({
          ...{ name: 'Jane', mail: '[hidden: email]', call: '[hidden: phone]' },
          photo: '[hidden: image]',
        });
        // Also not in what it says when something is not there.
        const lost = await get({
          mail: ['email', 'a'],
          call: ['phoneNumber', 'a'],
          name: ['name'],
        });
        expect(Object.keys(lost.missing)).toEqual(['mail', 'call']);
        expectNothing(lost);
        // And nobody finds out by looking for the one that has it.
        const id = async (what: string, is: string) => {
          const fields = { id: [{ its: [what], is }, 'id'] };
          const address = `${site.origin}/people/all`;
          const { values, missing } = await runner.get({ address, fields, headers: {} });
          return missing.id ?? values.id;
        };
        expect(await id('name', 'jane')).toBe('7');
        const answers = await Promise.all(
          [jane.email, 'nobody@a.test'].map((one) => id('email', one)),
        );
        expect(answers).toEqual(
          Array(2).fill('The email is hidden in the answer, so nothing can be found by it.'),
        );
        const glance = await runner.glance(`${site.origin}/people`, []);
        expectNothing(glance);
        expect(JSON.stringify(glance)).toContain('Jane Doe');
      });

      it('hides it in blanks, and learns nothing about it', async ({ runner }) => {
        const { tab } = await open(runner);
        const map = newMap(site.host);
        const guess = await runner.teach(tab, map, { mail: [jane.email] });
        expect(guess).toMatchObject({ learned: [], absent: ['mail'] });
        const told = { order: ['Order 123456789012 of 2026-12-26'], mail: ['[hidden: email]'] };
        const { kind, learned } = await runner.teach(tab, map, told);
        expect(learned).toEqual(['order', 'mail']);
        expect(JSON.stringify(kind)).not.toContain(jane.email);
        for (const finished of [true, false]) {
          const address = `${site.origin}/people`;
          const kinds = [{ ...kind, finished }];
          const found = await runner.read({ address, kinds, values: {}, names: Object.keys(told) });
          expectNothing(found);
          expect(found.values).toEqual({ order: told.order[0], mail: '[hidden: email]' });
        }
      });

      it('lets an agent use what it can not see', async ({ runner }) => {
        const inbox = await open(runner, '/inbox');
        const click = { do: 'click', ref: refOf(inbox, '\\[hidden: email\\]') } as const;
        const change = await runner.act(inbox.tab, click);
        const letter = await runner.look(inbox.tab);
        expect(letter.lines.join()).toContain('A letter about bread');
        expectNothing([inbox, change, letter]);
      });

      it('does not tell when an agent guesses', async ({ runner }) => {
        const { tab } = await open(runner);
        expect(await runner.wait(tab, jane.email, 0)).toMatchObject({ found: false });
        expect(await runner.wait(tab, 'Jane Doe', 0)).toMatchObject({ found: true });
        const guess = await runner.find(tab, jane.email, 'click', 0);
        expect('ref' in guess).toBe(false);
        expect(JSON.stringify(guess)).not.toContain('mailto');
      });

      it('hides what a page says in a box, and leaves what the agent wrote', async ({ runner }) => {
        const alert = await open(runner, '/alert');
        const told = await runner.act(alert.tab, { do: 'click', ref: refOf(alert, 'Tell') });
        expectNothing(told);
        expect(told.notices.join()).toContain('Write to [hidden: email]');
        const look = await open(runner);
        const text = 'sam@example.com';
        await runner.act(look.tab, { do: 'type', ref: refOf(look, 'Mail'), text, enter: false });
        const sent = await runner.act(look.tab, { do: 'click', ref: refOf(look, 'Send') });
        expect(sent.added.join()).toContain('Now sam@example.com and [hidden: email]');
      });

      it('shows nothing of a site with a manifest that nobody can read', async ({
        runner,
        rulings,
      }) => {
        const { tab } = await open(runner);
        rulings.splice(0, 1, { site: site.host, problem: 'Line 3: this is no rule.' });
        const refused = {
          message: expect.stringMatching(/has a mistake.*Line 3: this is no rule/),
        };
        await expect(runner.look(tab)).rejects.toMatchObject(refused);
        await expect(open(runner)).rejects.toMatchObject(refused);
        await expect(runner.screenshot(tab)).rejects.toMatchObject(refused);
        expectNothing(await runner.tabs());
        expect((await runner.open(`${other.origin}/list`)).lines.join()).toContain('Bread');
        const away = await runner.go(tab, `${other.origin}/list`);
        expect(away.lines.join()).toContain('Bread');
      });
    });

    describe('in files', () => {
      const how = { ms: 20_000, most: 1e6 };

      it('takes out what is in a text, and gives no image', async ({ runner }) => {
        const { files } = await runner.download(`${site.origin}/people/list.csv`, how);
        expect(files.map(({ name, data }) => [name, atob(data)])).toEqual([
          ['list.csv', 'name,email\nJane,[hidden: email]\n'],
        ]);
        // A slow machine may say first that it is still on its way.
        const { files: none, problems } = await vi.waitUntil(
          async () => {
            const got = await runner.download(`${site.origin}/people/photo`, how);
            return got.problems.some(({ problem }) => /on its way/.test(problem)) ? undefined : got;
          },
          { timeout: 15_000 },
        );
        expect(none).toEqual([]);
        expect(problems.map(({ problem }) => problem).join()).toMatch(/is an image/);
        const look = await open(runner);
        const pressed = await runner.download(look.tab, { ...how, ref: refOf(look, 'Photo') });
        expect(pressed.files).toEqual([]);
      });

      it('says when nobody can look into it', async ({ runner }) => {
        const { files, notices } = await runner.download(`${site.origin}/people/packed`, how);
        expect(files).toHaveLength(1);
        expect(notices.join()).toMatch(/is not plain text, so nobody looked/);
      });
    });

    describe('in pictures', () => {
      const shoot = async (runner: Runner, path = '') => {
        const { tab } = await open(runner, path);
        const { picture, hidden, notices } = await runner.screenshot(tab);
        return { tab, hidden, notices, has: coloursIn(picture) };
      };
      const none = { face: 0, post: 0, back: 0, slide: 0 };

      it('covers images, and what else it hides', async ({ runner, rulings }) => {
        const { hidden, notices, has } = await shoot(runner);
        expect(has).toMatchObject(none);
        expect(hidden.sort()).toEqual(['email', 'image', 'phone']);
        expect(notices).toEqual([]);
        // Four images of 100 by 100, of which one is wider, and two short texts. And nothing far away.
        expect(has.cover).toBeGreaterThan(45_000);
        expect(has.cover).toBeLessThan(65_000);
        // Small signs that are written into the page are a part of how it looks.
        expect(has.sign).toBeGreaterThan(1_400);
        rulings.length = 0;
        const plain = await shoot(runner);
        expect(plain.has).toMatchObject({
          face: 10_000,
          post: 10_000,
          back: 10_000,
          slide: 15_000,
        });
        expect(plain.has.cover).toBeLessThan(5_000);
      });

      it('leaves what stands in front of them', async ({ runner }) => {
        const { tab, has: before } = await shoot(runner);
        await runner.act(tab, { do: 'scroll', to: 'down' }).catch(() => {});
        const dialog = await shoot(runner, '/dialog');
        expect(dialog.has).toMatchObject(none);
        expect(dialog.has.dialog).toBeGreaterThan(390_000);
        expect(before.bar).toBeGreaterThan(70_000);
      });

      it('covers only those that lead to a person, when it says so', async ({
        runner,
        rulings,
      }) => {
        const rules = [{ hide: 'image' as const, linksTo: '/people/*', name: 'photo' }];
        const pages = [{ address: '/people*', rules }];
        rulings.splice(0, 1, { site: site.host, everywhere: [], pages });
        const { has, hidden, notices } = await shoot(runner);
        expect(has).toMatchObject({ face: 0, post: 10_000, back: 10_000, slide: 15_000 });
        expect(hidden).toEqual(['photo']);
        expect(notices).toEqual([]);
        // It is not there, so it can be any of them.
        const lost = await shoot(runner, '/jane');
        expect(lost.has).toMatchObject(none);
        expect(lost.notices.join()).toMatch(/hides photo, and that is not on this page/);
      });

      it('covers one that moves', async ({ runner }) => {
        for (let times = 0; times < 3; times++) {
          expect((await shoot(runner, '/moving')).has).toMatchObject(none);
        }
      });

      it('covers all of the place that one jumps around in, and says so', async ({ runner }) => {
        for (let times = 0; times < 3; times++) {
          const { has, notices } = await shoot(runner, '/jumping');
          expect(has).toMatchObject(none);
          expect(notices.join()).toContain('keeps moving');
          // Nothing else is covered.
          expect(has.bar).toBeGreaterThan(70_000);
        }
      });

      it('covers them in a page inside the page', async ({ runner }) => {
        for (const from of [site.origin, site.named, other.origin]) {
          const { has } = await shoot(runner, `/frame?q=${from}/people`);
          expect(has).toMatchObject(none);
          // And nothing else of it: the bar, and what is around the page.
          expect(has.bar).toBeGreaterThan(300 * 60 - 2_000);
          expect(has.sign).toBeGreaterThan(9 * 4 * 300);
          const over = await shoot(runner, `/over?q=${from}/people/jane`);
          expect(over.has).toMatchObject(none);
          expect(over.has.bar).toBeGreaterThan(1280 * 60 - 12_000);
        }
      });

      it('knows an image of the site again when it is alone in a tab', async ({ runner }) => {
        const far = await shoot(runner, `/far?q=${other.origin}`);
        expect(far.has).toMatchObject(none);
        const alone = await runner.open(`${other.origin}/people/pic/face`);
        const { picture } = await runner.screenshot(alone.tab);
        expect(coloursIn(picture)).toMatchObject(none);
      });

      it('says that a drawing is not covered', async ({ runner }) => {
        const { has, notices } = await shoot(runner, '/drawn');
        expect(has).toMatchObject(none);
        expect(notices.join()).toMatch(/drew something by itself/);
      });
    });
  });
}
