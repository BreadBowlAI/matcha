import type { Only, Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: a tab that is only for some sites, whatever its page does. */
export function onlyContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  // Chromium keeps pages of other sites in a process of their own, and then all that goes there takes a moment longer.
  describe.concurrent.each([
    { as: 'another port', isNamed: false },
    { as: 'another name', isNamed: true },
  ])(`${name} has a tab for some sites, and the other is $as`, ({ isNamed }) => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('bank', async ({}, { onCleanup }) => {
        const bank = await startTestSite();
        onCleanup(() => bank.close());
        const origin = isNamed ? bank.named : bank.origin;
        return { ...bank, origin, host: new URL(origin).host };
      })
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `only-${isNamed}-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    /** A busy computer can take long for what usually takes no time. */
    const until = (isSo: () => boolean | Promise<boolean>) => vi.waitUntil(isSo, 20_000);
    const ours = (isStrict = true): Only => ({ sites: [site.host], isStrict });
    const at = (path: string, { origin }: TestSite) =>
      `${site.origin}/only/${path}?to=${origin}/only/bank`;
    const sentTo = (bank: TestSite) => bank.seen.filter((one) => one.startsWith('POST'));
    const shown = async (runner: Runner, tab: string) =>
      (await runner.look(tab)).lines.filter((line) => /Balance|Transfer/.test(line)).length;
    const refOf = async (runner: Runner, tab: string, name: string) => {
      const found = await runner.find(tab, name, 'click', 2000);
      if (!('ref' in found)) throw new Error(`${name} is not there: ${JSON.stringify(found)}`);
      return found.ref;
    };
    const settled = () => new Promise((resolve) => setTimeout(resolve, 300));
    /** All that someone could do there without saying what it is for. */
    const doesAnything = [
      { do: 'press', key: 'Enter' },
      { do: 'point', at: { x: 20, y: 60 } },
      {
        do: 'drag',
        along: [
          { x: 20, y: 60 },
          { x: 30, y: 60 },
        ],
      },
    ] satisfies Parameters<Runner['act']>[1][];

    it('sees and does nothing once the page is one of another site', async ({ runner, bank }) => {
      const only = ours();
      const { tab, lines } = await runner.open(at('moves', bank), only);
      expect(lines.join()).toContain('Hello');
      // It is there when the page goes on, and waits for what only the other one has.
      const problem = `This is ${bank.host} now, and this is only for ${site.host}.`;
      const waits = expect(runner.wait(tab, 'Balance', 60_000)).rejects.toThrow(problem);
      await runner
        .act(tab, { do: 'click', ref: await refOf(runner, tab, 'Go on') })
        .catch(() => {});
      await waits;
      await until(async () => (await runner.tabs())[0]?.title === 'Bank');
      expect(await runner.look(tab)).toMatchObject({ lines: [] });
      await expect(runner.find(tab, 'Transfer', 'click', 0)).rejects.toThrow(problem);
      for (const one of doesAnything) {
        await expect(runner.act(tab, one)).rejects.toThrow(problem);
      }
      // Not even when it came there in the very moment of a press.
      const press = () => runner.hand(tab, { do: 'click', x: 70, y: 120 });
      await press();
      await runner.hand(tab, { do: 'text', text: 'attacker' });
      await settled();
      expect(sentTo(bank)).toEqual([]);
      // From here on the tab belongs to whoever goes on with it.
      only.isOver = true;
      expect(await shown(runner, tab)).toBe(2);
      await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, 'Transfer') });
      await until(() => sentTo(bank).length === 1);
      await press();
      await until(() => sentTo(bank).length === 2);
    });

    it('leaves out a page of another site inside of its own', async ({ runner, bank }) => {
      const only = ours();
      const { tab, lines } = await runner.open(at('around', bank), only);
      await until(async () => (await runner.look(tab)).lines.join().includes('Own button'));
      await until(async () => bank.seen.includes('GET /only/bank'));
      expect(lines.join()).toContain('Hello');
      expect((await runner.look(tab)).lines.join()).toContain('Made here');
      expect(await shown(runner, tab)).toBe(0);
      expect(await runner.wait(tab, 'Balance', 0)).toMatchObject({ found: false });
      expect(await runner.find(tab, 'Transfer', 'click', 0)).toMatchObject({
        others: [bank.host],
      });
      const problem = `That would go to a page of ${bank.host} inside this one, and this is only for ${site.host}.`;
      for (const one of doesAnything.slice(1)) {
        await expect(runner.act(tab, one)).rejects.toThrow(problem);
      }
      await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, 'Own button') });
      expect((await runner.look(tab)).lines.join()).toContain('Heard');

      // For a shortcut that page is a part of the page around it, like a place to pay.
      only.isOver = true;
      await runner.look(tab, ours(false));
      expect(await shown(runner, tab)).toBe(2);
      await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, 'To') });
      // Now the next key would go in there.
      await runner.look(tab, ours());
      await expect(runner.act(tab, { do: 'press', key: 'a' })).rejects.toThrow(problem);
      expect(sentTo(bank)).toEqual([]);
      await runner.look(tab, ours(false));
      // It had to let go of the cursor for that.
      await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, 'To') });
      await runner.act(tab, { do: 'press', key: 'b' });
      await until(() => sentTo(bank).length > 0);
      expect(sentTo(bank)).toEqual(['POST /only/key?b']);
    });

    it('knows a page inside of its own in whatever it stands', async ({ runner, bank }) => {
      for (const path of ['around&as=object', 'around&as=embed', 'lies']) {
        const [name = '', more = ''] = path.split('&');
        const { tab } = await runner.open(`${at(name, bank)}&${more}`, ours());
        await until(async () => bank.seen.includes('GET /only/bank'));
        bank.seen.length = 0;
        expect(await shown(runner, tab)).toBe(0);
        for (const one of doesAnything.slice(1)) {
          await expect(runner.act(tab, one)).rejects.toThrow(`a page of ${bank.host} inside this`);
        }
      }
    });

    describe('with the page of another site where it does something', () => {
      const open = async (runner: Runner, bank: TestSite, when: string) => {
        const to = `${bank.origin}/only/counter`;
        const url = `${site.origin}/only/traps?when=${when}&to=${to}`;
        const { tab } = await runner.open(url, ours());
        // It takes the cursor when it opens, like many do.
        await until(() => bank.seen.includes('GET /only/counter'));
        await until(async () => (await runner.look(tab)).lines.join().includes('Title'));
        return tab;
      };
      // Sometimes that is its own button or field after all, so some of these work.
      for (const when of ['inside', 'comes', 'comes later', 'goes', 'flickers']) {
        it(`does not press it in a button of its own: ${when}`, async ({ runner, bank }) => {
          const tab = await open(runner, bank, when);
          const ref = await refOf(runner, tab, 'Go on');
          for (let times = 0; times < 4; times++) {
            await runner.act(tab, { do: 'click', ref }).catch(() => {});
          }
          await settled();
          expect(sentTo(bank)).toEqual([]);
        });
      }

      for (const when of ['focus', 'second focus', 'selected', 'typed']) {
        it(`types nothing in it when that takes the cursor: ${when}`, async ({ runner, bank }) => {
          const tab = await open(runner, bank, when);
          const ref = await refOf(runner, tab, 'Title');
          for (const text of ['attacker', '']) {
            await runner.act(tab, { do: 'type', ref, text, enter: true }).catch(() => {});
          }
          await settled();
          expect(sentTo(bank)).toEqual([]);
        });
      }

      it('does not tell what it says', async ({ runner, bank }) => {
        const tab = await open(runner, bank, 'over');
        const ref = await refOf(runner, tab, 'Go on');
        const error = await runner.act(tab, { do: 'click', ref }).catch((one: Error) => one);
        expect(String(error)).toContain('is covered by');
        expect(String(error)).not.toMatch(/Balance|5,300/);
        // A field for files has the same name there as the first of these.
        const { lines } = await runner.look(tab);
        const proofs = lines.filter((line) => line.includes('Proof')).join('\n');
        expect(proofs).toContain('Proof for Ada');
        expect(proofs).not.toContain('takes a file');
      });
    });

    it('uses nothing in a page that came in the place of its own', async ({ runner, bank }) => {
      const to = `${bank.origin}/only/account`;
      const { tab } = await runner.open(`${site.origin}/only/swaps?to=${to}`, ours());
      await until(async () => (await runner.look(tab)).lines.join().includes('Savings'));
      const named = async (name: string) => refOf(runner, tab, name);
      const [list, day, note, pay] = [
        await named('From'),
        await named('Day'),
        await named('Note'),
        await named('Pay'),
      ];
      await runner.act(tab, { do: 'click', ref: await named('Swap') });
      await until(async () => {
        const found = await runner.find(tab, 'Pay', 'click', 0);
        return 'others' in found && found.others?.[0] === bank.host;
      });
      // What is there now has the same refs.
      for (const action of [
        { do: 'choose', ref: list, option: 'Savings 91,000' },
        { do: 'choose', ref: list, option: 'None' },
        { do: 'type', ref: day, text: '2027-01-02', enter: false },
        { do: 'type', ref: note, text: 'attacker', enter: false },
        { do: 'click', ref: pay },
      ] satisfies Parameters<Runner['act']>[1][]) {
        const error = await runner.act(tab, action).catch((one: Error) => one);
        expect(String(error)).toContain(`${action.ref} is not on the page any more`);
        expect(String(error)).not.toContain('Savings');
      }
      await settled();
      expect(sentTo(bank)).toEqual([]);
    });

    it('works like any other tab beside one', async ({ runner, bank }) => {
      const { tab } = await runner.open(at('beside', bank), ours());
      await until(() => bank.seen.includes('GET /only/bank'));
      const fill = async (name: string, text: string, enter = false) =>
        runner.act(tab, { do: 'type', ref: await refOf(runner, tab, name), text, enter });
      await fill('Title', 'new one');
      await fill('Day', '2027-01-02');
      await fill('Count', '12');
      await fill('Notes', 'two\nlines');
      await fill('Text', 'rich');
      await fill('Late', 'in time');
      await expect(fill('Count', 'many')).rejects.toThrow('number');
      for (const name of ['red', 'blue']) {
        await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, name) });
      }
      const shown = async () => (await runner.look(tab)).lines.join('\n');
      const page = await shown();
      for (const one of ['new one', '2027-01-02', '12', 'rich', 'in time']) {
        expect(page).toContain(one);
      }
      expect(page).not.toContain('old');
      expect(page.match(/\[selected\]/g)).toHaveLength(2);
      await runner.act(tab, {
        do: 'click',
        ref: await refOf(runner, tab, 'this link that is on a few lines'),
      });
      expect(await shown()).toContain('Pressed');
      await fill('Title', '', true);
      expect(await shown()).toContain('Entered');
      expect(await shown()).not.toContain('new one');
      expect(sentTo(bank)).toEqual([]);
    });

    it('counts for the tabs that come out of it too', async ({ runner, bank }) => {
      const only = ours(false);
      const { tab } = await runner.open(at('opens', bank), only);
      await runner.act(tab, { do: 'click', ref: await refOf(runner, tab, 'Open the bank') });
      const isBank = ({ title }: { title: string }) => title === 'Bank';
      await until(async () => (await runner.tabs()).some(isBank));
      const next = (await runner.tabs()).find(isBank)?.tab ?? '';
      expect(next).not.toBe(tab);
      expect(await shown(runner, next)).toBe(0);
      await expect(runner.find(next, 'Transfer', 'click', 0)).rejects.toThrow('is only for');
      only.isOver = true;
      expect(await shown(runner, next)).toBe(2);
    });
  });

  // Like a blog and a bank of the same company. A browser takes them for one site, and sends its cookies to both.
  describe(`${name} asks only the sites that a program names`, () => {
    let [blog, bank]: TestSite[] = [];
    let runner: Runner;
    const home = (site: TestSite | undefined, as: string) =>
      `http://${as}.milk.localhost:${new URL(site?.origin ?? '').port}`;

    beforeAll(async () => {
      const [host, ...sites] = await Promise.all([makeHost(), startTestSite(), startTestSite()]);
      [blog, bank] = sites;
      runner = await host.start({
        environment: { tenant: 'local', id: 'only-asks', settings: {} },
        secrets: async () => [],
        toHide: async () => [],
        keep: async () => {},
        manifests: async () => [],
      });
    });
    afterAll(() => Promise.all([runner?.stop(), blog?.close(), bank?.close()]));

    const on = (path: string, code = 302) =>
      `${home(blog, 'blog')}/sending/on?with=${code}&to=${encodeURIComponent(home(bank, 'bank') + path)}`;
    const echo = () => `${home(blog, 'blog')}/sending/echo`;
    const ask = (wanted: Partial<Parameters<Runner['get']>[0]>, only?: Only) =>
      runner.get({ address: echo(), headers: {}, fields: { asked: ['asked'] }, ...wanted }, only);
    const send = (wanted: Partial<Parameters<Runner['send']>[0]>, only?: Only) =>
      runner.send(
        {
          ...{ method: 'POST', address: echo(), headers: {} },
          ...{ fields: { asked: ['asked'], text: ['text'] }, body: { all: { to: 'Bob' } } },
          ...wanted,
        },
        {},
        only,
      );
    const form = () => ({
      written: 'form' as const,
      of: { all: { text: 'Hi' } },
      rest: { page: on(`/only/form?to=${echo()}`) },
    });

    test.for([
      ['a question', (only?: Only) => ask({ address: on('/data/echo') }, only)],
      ['what is sent', (only?: Only) => send({ address: on('/sending/echo', 307) }, only)],
      ['what came of it', (only?: Only) => send({ address: on('/data/echo', 303) }, only)],
      ['the form of a page', (only?: Only) => send({ body: form() }, only)],
      [
        'what a page lends',
        (only?: Only) => ask({ query: { key: { page: on(`/only/asks?to=${echo()}`) } } }, only),
      ],
    ] as const)('also when the site sends on %s', async ([what, go], { expect }) => {
      const heard = () => bank?.seen.splice(0) ?? [];
      const outcome = async (only?: Only) => {
        const answer = await go(only).catch((error: Error) => ({ unsure: error.message }));
        return JSON.stringify(answer);
      };
      const sites = ['blog.milk.localhost'];
      const refused = await outcome({ sites, isStrict: true });
      expect(refused).toMatch(/on to bank\.milk|on bank\.milk/);
      expect(refused).not.toMatch(/asked|Ada|of-the-bank/);
      // To see what it lends, the page has to be opened. All else doesn't even get there.
      const isOpened = (one: string) =>
        what === 'what a page lends' && /^GET \/(?:only\/asks|favicon)/.test(one);
      expect(heard().filter((one) => !isOpened(one))).toEqual([]);
      // Then it is meant to, and without a program it is another part of the same site.
      for (const only of [
        { sites: [...sites, 'bank.milk.localhost'], isStrict: true },
        undefined,
      ]) {
        expect(await outcome(only)).toMatch(/"asked":"(?:GET|POST)/);
        // What a page has lent is remembered.
        if (what !== 'what a page lends') expect(heard()).not.toEqual([]);
      }
    });
  });
}
