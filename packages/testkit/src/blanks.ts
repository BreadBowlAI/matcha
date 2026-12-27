import { fillSteps, newMap, type PageKind, type SiteMap, withPage } from '@matcha/blanks';
import {
  type Environment,
  type Runner,
  type RunnerHost,
  type Secret,
  toHideOf,
} from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: reading, learning and changing blanks. */
export function blanksContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} fills in blanks`, () => {
    let host: RunnerHost;
    let other: TestSite;
    let count = 0;

    beforeAll(async () => {
      [host, other] = await Promise.all([makeHost(), startTestSite()]);
    });
    afterAll(() => other?.close());

    const password = 'correct horse';
    const it = test
      // A site for each test, because they change it.
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('site', async ({}, { onCleanup }) => {
        const site = await startTestSite();
        onCleanup(() => site.close());
        return site;
      })
      .extend('start', ({ site }, { onCleanup }) => {
        const vault: Secret[] = [
          {
            name: 'site-login',
            kind: 'login',
            sites: [site.host],
            username: 'sam',
            value: password,
          },
        ];
        const started: Runner[] = [];
        onCleanup(async () => {
          await Promise.all(started.map((runner) => runner.stop()));
        });
        return async (more: Partial<Environment> = {}) => {
          const id = `blanks-${++count}`;
          const runner = await host.start({
            environment: { tenant: 'local', id, settings: {}, ...more },
            secrets: async () => vault,
            toHide: async () => vault.flatMap(toHideOf),
            keep: async () => {},
            manifests: async () => [],
          });
          started.push(runner);
          return runner;
        };
      })
      .extend('runner', ({ start }) => start());

    const lookFor = async (runner: Runner, tab: string, what: string) => {
      const { lines } = await runner.look(tab);
      const line = lines.find((one) => one.includes(what)) ?? '';
      const ref = /\[((?:f\d+)?e\d+)\]/.exec(line.slice(line.indexOf(what)))?.[1];
      if (!ref) throw new Error(`No ${what} in:\n${lines.join('\n')}`);
      return ref;
    };
    /** Teaches pages one after another, like an agent that says "learn" on each. */
    const teach = async (
      runner: Runner,
      { origin, host: site }: TestSite,
      lessons: [path: string, told: Record<string, string[]>][],
    ) => {
      let map: SiteMap = newMap(site);
      for (const [path, told] of lessons) {
        const { tab } = await runner.open(origin + path);
        // On a slow machine, what a web app asks for comes later than the page.
        const [first = ''] = Object.values(told)[0] ?? [];
        if (path.startsWith('/goods/')) await runner.wait(tab, first, 10_000);
        const taught = await runner.teach(tab, map, told);
        expect(taught).toMatchObject({
          learned: Object.keys(told),
          absent: [],
          vague: [],
          few: [],
          unpicked: [],
        });
        map = withPage(map, taught.kind, taught.old);
        await runner.close(tab);
      }
      return { map, kind: map.pages[0] as PageKind };
    };
    const read = (
      runner: Runner,
      address: string,
      kind: PageKind,
      names: string[],
      limit?: number,
    ) =>
      runner.read({
        address,
        kinds: [kind],
        values: { id: address.replace(/.*\//, '') },
        names,
        limit,
      });

    const ticket1 = { title: ['Door squeaks'], by: ['Ada Low'], state: ['Open'] };
    const ticket2 = { title: ['Lamp is broken'], by: ['Bo Chen'], state: ['Open'] };

    it('reads on every page what it was taught on two', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [
        ['/tickets/1', ticket1],
        ['/tickets/2', ticket2],
      ]);
      expect(kind).toMatchObject({ address: '/tickets/{id}', finished: true });
      const names = ['title', 'by', 'state'];
      expect(await read(runner, `${site.origin}/tickets/3`, kind, names)).toMatchObject({
        values: { title: 'No hot water', by: 'Cy Diaz', state: 'Open' },
        missing: {},
        by: 'finished',
      });
      const drawn = { ...kind, finished: false };
      expect(await read(runner, `${site.origin}/tickets/4`, drawn, names)).toMatchObject({
        values: { title: 'Key got lost', by: 'Di Evans', state: 'Open' },
        by: 'page',
      });
      // It read in pages of its own, and cleaned up.
      expect(await runner.tabs()).toEqual([]);
    });

    it('reads what an old address leads to, without asking for it twice', async ({
      runner,
      site,
    }) => {
      const { kind } = await teach(runner, site, [
        ['/tickets/1', ticket1],
        ['/tickets/2', ticket2],
      ]);
      const old = { ...kind, address: '/problems/{id}' };
      const visit = { address: `${site.origin}/problems/3`, kinds: [old], values: { id: '3' } };
      const names = ['title', 'state'];
      site.seen.length = 0;
      expect(await runner.read({ ...visit, others: [kind], names })).toMatchObject({
        ...{ values: { title: 'No hot water', state: 'Open' }, missing: {}, by: 'finished' },
        ...{ kind: 1, url: `${site.origin}/tickets/3` },
      });
      expect(site.seen).toEqual(['GET /problems/3', 'GET /tickets/3']);
      // Nothing is known there? Then it still looks at the page itself.
      expect(await runner.read({ ...visit, names })).toMatchObject({ by: 'page' });
    });

    it('finds the data a web app loads, and asks for that itself', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [
        ['/goods/1', { name: ['Mug'], price: ['$4.00'] }],
        ['/goods/2', { name: ['Tea pot'], price: ['$7.00'] }],
      ]);
      expect(kind).toMatchObject({ finished: false, data: { address: '/api/goods/{id}' } });
      site.seen.length = 0;
      const found = await read(runner, `${site.origin}/goods/4`, kind, ['name', 'price']);
      expect(found).toMatchObject({ values: { name: 'Kettle', price: '$13.00' }, by: 'data' });
      expect(site.seen).toEqual(['GET /api/goods/4']);
      // Without its data, the page itself still says it.
      const { data: _, ...plain } = kind;
      const drawn = await read(runner, `${site.origin}/goods/4`, plain, ['name', 'price']);
      expect(drawn).toMatchObject({ values: { name: 'Kettle', price: '$13.00' }, by: 'page' });
    });

    it('learns a list from two of its rows, and reads on', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [
        [
          '/catalog?q=tea',
          { words: ['tea'], name: ['Tea pot', 'Tea tin'], price: ['$7.00', '$10.00'] },
        ],
      ]);
      expect(kind.address).toBe('/catalog?q={words}');
      const address = `${site.origin}/catalog?q=t`;
      const names = ['name', 'price'];
      expect(await read(runner, address, kind, names)).toMatchObject({
        rows: [
          { name: 'Tea pot', price: '$7.00' },
          { name: 'Tea tin', price: '$10.00' },
        ],
        more: true,
      });
      for (const one of [kind, { ...kind, finished: false }]) {
        const { rows, more } = await read(runner, address, one, names, 5);
        expect(rows.map(({ name }) => name)).toEqual([
          ...['Tea pot', 'Tea tin', 'Kettle', 'Tea spoon', 'Tray'],
        ]);
        expect(more).toBe(true);
      }
    });

    it('learns where a ref points', async ({ runner, site }) => {
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      const ref = await lookFor(runner, tab, 'checkbox "Watch this"');
      const told = { watched: [`@${ref}`] };
      const { kind, learned } = await runner.teach(tab, newMap(site.host), told);
      expect(learned).toEqual(['watched']);
      const found = await read(runner, `${site.origin}/tickets/2`, kind, ['watched']);
      expect(found.values).toEqual({ watched: 'off' });
    });

    it('says what is not there, and what a list needs', async ({ runner, site }) => {
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      const none = await runner.teach(tab, newMap(site.host), { title: ['Window'] });
      expect(none).toMatchObject({ learned: [], absent: ['title'] });
      const { kind } = await teach(runner, site, [['/tickets/1', ticket1]]);
      const found = await read(runner, `${site.origin}/account`, kind, ['title']);
      expect(found).toMatchObject({ values: {}, missing: { title: [] }, signed_out: true });
    });

    it('sees how a button changes something, and does it on another page', async ({
      runner,
      site,
    }) => {
      const { map } = await teach(runner, site, [
        ['/tickets/1', ticket1],
        ['/tickets/2', ticket2],
      ]);
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      await runner.act(tab, { do: 'click', ref: await lookFor(runner, tab, '"Close ticket"') });
      const seen = await runner.watch(tab, map);
      expect(seen?.moves).toEqual([{ name: 'state', from: 'Open', to: 'Closed' }]);
      const [move] = seen?.kind.blanks.state?.moves ?? [];
      expect(move).toEqual({
        ...{ from: 'Open', to: 'Closed' },
        steps: [{ do: 'click', on: { role: 'button', name: 'Close ticket' } }],
      });
      const next = await runner.open(`${site.origin}/tickets/3`);
      expect(await runner.perform(next.tab, move?.steps ?? [])).toEqual({
        did: ['click button "Close ticket"'],
      });
      expect(site.desk.tickets.get('3')?.state).toBe('Closed');
      expect(site.desk.tickets.get('2')?.state).toBe('Open');
    });

    it('learns from what was done before the lesson too', async ({ runner, site }) => {
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      const ref = await lookFor(runner, tab, 'textbox "New title"');
      await runner.act(tab, { do: 'type', ref, text: 'Door is fine', enter: true });
      const told = { title: ['Door is fine'], state: ['Open'] };
      const { kind, moves } = await runner.teach(tab, newMap(site.host), told);
      expect(moves).toEqual([{ name: 'title', from: 'Door squeaks', to: 'Door is fine' }]);
      // It works for any title now, and the one that was typed is not in the steps.
      expect(kind.blanks.title?.moves).toEqual([
        {
          steps: [
            { do: 'type', on: { role: 'textbox', name: 'New title' }, text: '{}', enter: true },
          ],
        },
      ]);
    });

    it('learns to pick and to tick', async ({ runner, site }) => {
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      const size = await lookFor(runner, tab, 'combobox "Priority"');
      await runner.act(tab, { do: 'choose', ref: size, option: 'High' });
      const box = await lookFor(runner, tab, 'checkbox "Watch this"');
      await runner.act(tab, { do: 'click', ref: box });
      const again = await lookFor(runner, tab, 'checkbox "Watch this"');
      const told = { priority: ['High'], watched: [`@${again}`] };
      const { kind, moves } = await runner.teach(tab, newMap(site.host), told);
      expect(moves.map(({ name, to }) => [name, to])).toEqual([
        ['priority', 'High'],
        ['watched', 'on'],
      ]);
      expect(kind.blanks.watched?.moves?.[0]).toMatchObject({ from: 'off', to: 'on' });
    });

    it('learns which one of a group is picked, and picks another', async ({ runner, site }) => {
      const { map, kind } = await teach(runner, site, [['/tickets/1', { team: ['Day'] }]]);
      expect(JSON.stringify(kind.blanks.team)).not.toContain('"read":"text"');
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      await runner.act(tab, { do: 'click', ref: await lookFor(runner, tab, 'radio "Night"') });
      const seen = await runner.watch(tab, map);
      expect(seen?.moves).toEqual([{ name: 'team', from: 'Day', to: 'Night' }]);
      // One was enough to see how to get any of them.
      const [move] = seen?.kind.blanks.team?.moves ?? [];
      expect(move).toEqual({ steps: [{ do: 'click', on: { role: 'radio', name: '{}' } }] });
      const found = await read(runner, `${site.origin}/tickets/1`, kind, ['team']);
      expect(found.values).toEqual({ team: 'Night' });
      const wrong = await runner.teach(tab, newMap(site.host), { team: ['Weekend'] });
      expect(wrong).toMatchObject({ learned: [], unpicked: ['team'] });
      const other = await lookFor(runner, tab, 'radio "Day"');
      const pointed = await runner.teach(tab, newMap(site.host), { team: [`@${other}`] });
      expect(pointed).toMatchObject({ learned: ['team'], values: { team: 'Night' } });
    });

    it('reads what was picked, and not what the site had picked', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [
        ['/settings/1', { theme: ['Auto'] }],
        ['/settings/2', { theme: ['Auto'] }],
      ]);
      const { tab } = await runner.open(`${site.origin}/settings/1`);
      const ref = await lookFor(runner, tab, 'combobox "Theme"');
      await runner.act(tab, { do: 'choose', ref, option: 'Dark' });
      const found = await read(runner, `${site.origin}/settings/3`, kind, ['theme']);
      expect(found).toMatchObject({ values: { theme: 'Dark' }, by: 'page' });
    });

    it('is not confused by two copies of one list', async ({ runner, site }) => {
      const { map } = await teach(runner, site, [['/tickets/4', { priority: ['Low'] }]]);
      const { tab } = await runner.open(`${site.origin}/tickets/4`);
      const ref = await lookFor(runner, tab, 'combobox "Priority"');
      await runner.act(tab, { do: 'choose', ref, option: 'High' });
      const seen = await runner.watch(tab, map);
      expect(seen).toMatchObject({ moves: [{ name: 'priority', to: 'High' }], unclear: [] });
      const next = await runner.open(`${site.origin}/tickets/2`);
      const [move] = seen?.kind.blanks.priority?.moves ?? [];
      await runner.perform(next.tab, fillSteps(move?.steps ?? [], 'High', {}));
      expect(site.desk.tickets.get('2')?.priority).toBe('High');
    });

    it('says when it could not see which button did it', async ({ runner, site }) => {
      const { map } = await teach(runner, site, [['/tickets/4', { state: ['Open'] }]]);
      const { tab } = await runner.open(`${site.origin}/tickets/4`);
      await runner.act(tab, { do: 'click', ref: await lookFor(runner, tab, '"Close ticket"') });
      expect(await runner.watch(tab, map)).toMatchObject({ moves: [], unclear: ['state'] });
    });

    it('does not believe a change that is gone when you look again', async ({ runner, site }) => {
      const { map } = await teach(runner, site, [['/tickets/1', ticket1]]);
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      await runner.act(tab, { do: 'click', ref: await lookFor(runner, tab, '"Only pretend"') });
      expect((await runner.look(tab)).lines.join()).toContain('Closed');
      const unsaved = [{ name: 'state', from: 'Open', to: 'Closed' }];
      expect(await runner.watch(tab, map)).toMatchObject({ moves: [], unclear: [], unsaved });
    });

    it('never keeps words that were typed for something else', async ({ runner, site }) => {
      const { map } = await teach(runner, site, [['/tickets/1', ticket1]]);
      const { tab } = await runner.open(`${site.origin}/tickets/1`);
      const ref = await lookFor(runner, tab, 'textbox "New title"');
      await runner.act(tab, { do: 'type', ref, text: 'my own diary', enter: false });
      await runner.act(tab, { do: 'click', ref: await lookFor(runner, tab, '"Close ticket"') });
      expect(JSON.stringify((await runner.watch(tab, map)) ?? {})).not.toContain('diary');
    });

    it('finds everything again after a new design', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [
        ['/tickets/1', ticket1],
        ['/tickets/2', ticket2],
      ]);
      const names = ['state', 'by'];
      expect(await runner.findAgain(kind, names, site.origin)).toBeUndefined();
      site.desk.isRedesigned = true;
      const lost = await read(runner, `${site.origin}/tickets/3`, kind, names);
      expect(lost.values).toEqual({});
      const again = await runner.findAgain(kind, names, site.origin);
      expect(again).toBeDefined();
      const found = await read(runner, `${site.origin}/tickets/3`, again as PageKind, names);
      expect(found.values).toEqual({ state: 'Open', by: 'Cy Diaz' });
    });

    it('says that it is signed out, and reads with the login that is there', async ({
      runner,
      site,
      start,
    }) => {
      const { tab } = await runner.open(`${site.origin}/login`);
      expect(await runner.signIn('site-login', tab)).toMatchObject({ signed_in: true });
      const { kind } = await teach(runner, site, [
        ['/orders/3', { title: ['Order 3'], total: ['$34.50'] }],
      ]);
      const names = ['title', 'total'];
      const address = `${site.origin}/orders/5`;
      const { values } = await read(runner, address, kind, names);
      expect(values).toEqual({ title: 'Order 5', total: '$54.50' });
      // The sign-in page has a heading as well, and that is not the title of an order.
      const drawn = { ...kind, finished: false };
      for (const one of [kind, drawn]) {
        const stranger = await start();
        const found = await read(stranger, address, one, names);
        expect(found).toMatchObject({ values: {}, signed_out: true });
      }
    });

    it('reads nothing when the site sends us somewhere else', async ({ runner, site }) => {
      const { kind } = await teach(runner, site, [['/tickets/1', ticket1]]);
      const address = `${site.origin}/away?to=${other.origin}/tickets/2`;
      for (const one of [kind, { ...kind, finished: false }]) {
        const found = await runner.read({ address, kinds: [one], values: {}, names: ['title'] });
        expect(found).toMatchObject({ values: {}, missing: { title: [] } });
      }
    });

    it('hides secrets before it looks at anything', async ({ runner, site }) => {
      const { tab } = await runner.open(`${site.origin}/show?q=${password}`);
      const none = await runner.teach(tab, newMap(site.host), { said: [password] });
      expect(none.absent).toEqual(['said']);
      const { kind } = await runner.teach(tab, newMap(site.host), {
        said: ['[secret: site-login]'],
      });
      expect(JSON.stringify(kind)).not.toMatch(/correct.{0,3}horse/);
      const address = `${site.origin}/show?q=${password}`;
      const found = JSON.stringify(await read(runner, address, kind, ['said']));
      expect(found).toContain('[secret: site-login]');
      expect(found).not.toMatch(/correct.{0,3}horse/);
      expect(found).not.toContain(btoa(password));
    });
  });
}
