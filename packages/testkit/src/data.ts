import type { Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { keys, MANY_KEYS } from './data-pages.ts';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: asking a site for its own data, without a page. */
export function dataContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} asks for data`, () => {
    let site: TestSite;
    let other: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, other, host] = await Promise.all([startTestSite(), startTestSite(), makeHost()]);
    });
    afterAll(() => Promise.all([site?.close(), other?.close()]));

    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `data-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    type Wanted = Parameters<Runner['get']>[0];
    const ask = (runner: Runner, path: string, fields: Wanted['fields'], headers = {}) =>
      runner.get({ address: `${site.origin}/data${path}`, fields, headers });
    const title: Wanted['fields'] = { title: ['books', true, 'title'] };

    it('gives the fields, and opens nothing', async ({ runner }) => {
      const fields: Wanted['fields'] = {
        ...{ ...title, author: ['books', true, 'author'], total: ['total'] },
        ...{ first: ['books', 0, 'id'], price: ['books', 0, 'price'] },
      };
      expect(await ask(runner, '/books', fields)).toEqual({
        ...{ url: `${site.origin}/data/books`, status: 200 },
        values: { total: '2', first: 'b1', price: null },
        // What a site says as a number is one for a program too.
        kinds: { total: 'number' },
        rows: [
          { title: 'Good Omens', author: 'Pratchett, Gaiman' },
          { title: 'Mort & more', author: 'Pratchett' },
        ],
        missing: { price: 'books[0] has no price. It has id, title, author[].' },
      });
      expect(await runner.tabs()).toEqual([]);
      const one = (is: string): Wanted['fields'] => ({
        id: ['books', { its: ['title'], is }, 'id'],
      });
      expect((await ask(runner, '/books', one('mort & more'))).values).toEqual({ id: 'b2' });
      expect((await ask(runner, '/books', one('Mort'))).missing).toEqual({
        id: 'None of the 2 in books has the title "Mort".',
      });
      // Several at once, and one after the other.
      const many = await Promise.all([1, 2, 3].map(() => ask(runner, '/books', title)));
      expect(new Set(many.map((one) => JSON.stringify(one.rows))).size).toBe(1);
      expect((await runner.open(site.origin)).tab).toBe('t1');
    });

    it('reads a table too', async ({ runner }) => {
      const whole = (path: string) =>
        runner.get({
          address: `${site.origin}/data${path}`,
          fields: {},
          isWhole: true,
          headers: {},
        });
      expect((await whole('/books.csv')).whole).toEqual([
        { id: 'b1', 'Full title': 'Good, Omens', note: 'Two\nlines' },
        { id: 'b2', 'Full title': 'Mort', note: '' },
      ]);
      const fields: Wanted['fields'] = { title: [true, 'Full title'] };
      expect((await ask(runner, '/books.csv', fields)).rows).toEqual([
        { title: 'Good, Omens' },
        { title: 'Mort' },
      ]);
      expect(await whole('/odd.csv')).toMatchObject({ instead: 'a,b 1,2,3' });
    });

    it('asks as whoever is signed in, the way that a page of the site does', async ({ runner }) => {
      const mine = (): ReturnType<Runner['get']> =>
        runner.get({
          address: `${site.origin}/api/private`,
          fields: { name: ['results', true, 'name'] },
          headers: {},
        });
      expect(await mine()).toMatchObject({ status: 401, rows: [] });
      const { tab, lines } = await runner.open(`${site.origin}/login`);
      const ref = (label: string) =>
        new RegExp(`"${label}"[^\\n]*?\\[(e\\d+)\\]`).exec(lines.join('\n'))?.[1] ?? '';
      const type = (to: string, text: string, enter: boolean) =>
        runner.act(tab, { do: 'type', ref: ref(to), text, enter });
      await type('Username', 'sam', false);
      await type('Password', 'correct horse', true);
      expect(await mine()).toMatchObject({ status: 200, rows: [{ name: 'Only for you' }] });

      const headers = { 'x-app': 'web', accept: 'text/x-books' };
      const { values } = await ask(
        runner,
        '/echo?q=a%20b',
        {
          asked: ['asked'],
          app: ['headers', 'x-app'],
          accept: ['headers', 'accept'],
          from: ['headers', 'referer'],
          site: ['headers', 'sec-fetch-site'],
          mode: ['headers', 'sec-fetch-mode'],
        },
        headers,
      );
      expect(values).toMatchObject({
        ...{ asked: 'GET /data/echo?q=a%20b', app: 'web', accept: 'text/x-books' },
        ...{ from: `${site.origin}/`, site: 'same-origin' },
      });
    });

    it('repeats a cookie, and says when there is none', async ({ runner }) => {
      const guarded = () => ask(runner, '/guarded', title, { 'x-csrf': { cookie: 'csrf' } });
      await expect(guarded()).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: expect.stringContaining(`${site.host} has no cookie csrf here yet`),
        next: `open ${site.host}`,
      });
      await runner.open(`${site.origin}/data`);
      expect((await guarded()).rows).toHaveLength(2);
      // Without it the site says no.
      expect(await ask(runner, '/guarded', title)).toMatchObject({
        ...{ status: 403, rows: [], instead: '{"error":"Where are you from?"}' },
      });
    });

    it('goes along to another part of the site, and never to another site', async ({ runner }) => {
      const { port } = new URL(site.origin);
      const get = (address: string) =>
        runner.get({ address, fields: { host: ['host'], total: ['total'] }, headers: {} });
      expect(await get(`http://tea.localhost:${port}/data/www`)).toMatchObject({
        ...{ url: `http://www.tea.localhost:${port}/data/www`, values: { host: 'www' } },
      });
      expect(await get(`${site.origin}/data/moved?q=/data/books`)).toMatchObject({
        ...{ url: `${site.origin}/data/books`, values: { total: '2' } },
      });
      await expect(get(`${site.origin}/data/moved?q=${other.origin}/data/books`)).rejects.toThrow(
        `${site.host} sends this on to ${other.host}.`,
      );
      expect(other.seen).toEqual([]);
    });

    it('asks again when the connection was lost on the way', async ({ runner }) => {
      expect(await ask(runner, '/shaky?q=data', title)).toMatchObject({ status: 200 });
      const { lines } = await runner.open(`${site.origin}/data/shaky?q=page`);
      expect(lines.join()).toContain('Omens');
    });

    it('reads what a page has with it, and says when there is nothing', async ({ runner }) => {
      const name: Wanted['fields'] = { name: ['shop-state', 'shop', 'name'] };
      expect((await ask(runner, '', name)).values).toEqual({ name: 'Paper Moon' });
      const instead = async (path: string) => {
        const { status, values, rows, instead } = await ask(runner, path, name);
        expect([values, rows]).toEqual([{}, []]);
        return [status, instead];
      };
      expect(await instead('/words')).toEqual([200, 'Our books']);
      expect(await instead('/robots')).toEqual([200, 'Just a moment...']);
      expect(await instead('/nowhere')).toEqual([404, '']);
      const broken = await instead('/broken');
      expect(broken).toEqual([500, expect.stringContaining('"error":"Oh no"')]);
      expect(String(broken)).not.toContain('tok-55667788');
    });

    it('shows no key, also not when it says what is wrong', async ({ runner }) => {
      const secret = 'tok-87654321';
      const { values } = await ask(runner, '/books', { key: ['access_token'] });
      expect(values.key).toMatch(/^\[hidden h\d+: 12 letters\]$/);
      const wrong = await ask(runner, '/books', { key: ['access_token', 'id'], it: ['id'] });
      expect(wrong.missing).toEqual({
        key: 'access_token is only a text.',
        it: 'The answer has no id. It has total, books[], access_token.',
      });
      expect(JSON.stringify(wrong)).not.toContain(secret);
    });

    it('gives a program all of the data, but no key, and of a page what it has', async ({
      runner,
    }) => {
      const whole = (path: string) =>
        runner.get({
          address: `${site.origin}/data${path}`,
          ...{ fields: {}, headers: {}, isWhole: true },
        });
      const books = await whole('/books');
      expect(books.whole).toMatchObject({
        total: 2,
        // As it is, because a program can send it back.
        books: [
          { title: 'Good <b>Omens</b>', author: ['Pratchett', 'Gaiman'] },
          { title: 'Mort &amp; more' },
        ],
        access_token: expect.stringMatching(/^\[hidden h\d+: 12 letters\]$/),
      });
      expect(JSON.stringify(books)).not.toContain('tok-87654321');
      // There is some data with this page, but that is not what someone means who asks for all of it.
      const page = await whole('');
      expect(page).toMatchObject({ values: {}, whole: '(title)  Books\n(h1)  Books' });
      expect(page).not.toHaveProperty('instead');
      expect((await ask(runner, '', { it: ['(title)', 0, '@text'] })).values).toEqual({
        it: 'Books',
      });
      expect(await whole('/broken')).not.toHaveProperty('whole');
    });

    it('says what a page has when nothing of it was asked for, but no key', async ({ runner }) => {
      const wrong = await ask(runner, '/many-keys', { it: ['(h3)', 0, '@text'] });
      expect(wrong.missing).toEqual({ it: 'Nothing on the page is (h3).' });
      const whole = await runner.get({
        address: `${site.origin}/data/many-keys`,
        ...{ fields: {}, headers: {}, isWhole: true },
      });
      const rows = [
        '(table > tbody > tr)[]  40 or more of them, and in each:',
        expect.stringMatching(/^ {2}\(> td\) {2}\[hidden h\d+: 30 letters\]$/),
      ];
      const [, ...inWhole] = String(whole.whole).split('\n');
      expect([wrong.there, inWhole]).toEqual([rows, rows]);
      const single = await ask(runner, '/keys', { it: ['(h3)', 0, '@text'] });
      expect(JSON.stringify([wrong, whole, single])).not.toMatch(/\b[A-Za-z\d]{20,}\b/);
      // Some of it was there. And this is no page.
      const some = { it: ['(h3)', 0, '@text'], title: ['(h1)', 0, '@text'] } as Wanted['fields'];
      expect(await ask(runner, '/keys', some)).not.toHaveProperty('there', expect.anything());
      const data = await ask(runner, '/books', { it: ['nothing'] });
      expect(data).not.toHaveProperty('there', expect.anything());
    });

    it('hides all keys of a page, also when those are too many for a number each', async ({
      runner,
    }) => {
      const { rows } = await ask(runner, '/many-keys', { key: ['(td)', true, '@text'] });
      expect(rows).toHaveLength(MANY_KEYS);
      const shown = rows.filter(({ key }) => !/^\[hidden(?: h\d+)?: 30 letters\]$/.test(key ?? ''));
      expect(shown).toEqual([]);
    });

    it('takes the thing itself too, where someone names it once more', async ({ runner }) => {
      const read = async (...of: string[]) => {
        const names = of.map((one, at) => [`a${at}`, ['(td)', true, one, 0, '@text']]);
        return (await ask(runner, '/keys', Object.fromEntries(names))).rows[1];
      };
      expect(await read('(.)', '(td)', '(tr > td)')).toEqual({
        a0: 'Mine',
        a1: 'Mine',
        a2: 'Mine',
      });
      expect(await read('(.)', '(b)', '(> td)')).toEqual({ a0: 'Mine', a1: null, a2: null });
      // What is in there comes first.
      const row = await ask(runner, '/keys', {
        it: ['(table)', 0, '(tr, table)', true, '(td:last-child)', 0, '@text'],
      });
      expect(row.rows).toEqual([{ it: 'Mine' }]);
    });

    it('tells nobody what is hidden, not even letter by letter', async ({ runner }) => {
      const has = async (selector: string, name = '@name') => {
        const { values } = await ask(runner, '/keys', { it: [selector, 0, name] });
        return values.it ?? null;
      };
      const { values } = await ask(runner, '/keys', {
        ...{ key: ['(input)', 0, '@value'], token: ['(b)', 0, '@data-token'] },
        pin: ['([type=password])', 0, '@value'],
      });
      for (const one of Object.values(values)) expect(one).toMatch(/^\[(?:hidden h\d+: |secret: )/);
      // Whoever gets an answer to these can ask for the next letter, and then for the one after that.
      for (const [name, value] of [
        ['value', keys.field],
        ['value', keys.pin],
        ['data-token', keys.token],
      ] as const) {
        for (const how of ['^=', '*=', '=', '$=']) {
          const part = how === '^=' ? value.slice(0, 1) : how === '=' ? value : value.slice(-3);
          expect(await has(`([${name}${how}"${part}"])`, '@text')).toBeNull();
          expect(await has(`(body:has([${name}${how}"${part}"]) h1)`, '@text')).toBeNull();
        }
      }
      expect(await has('(i[data-kind^="t"])', '@text')).toBe('green');
      // Right or wrong: it has to say the same.
      const row = (is: string) =>
        ask(runner, '/keys', {
          it: ['(tr)', { its: ['(td)', 0, '@text'], is }, '(td)', 1, '@text'],
        });
      const [right, wrong] = [await row(keys.field), await row('no such key')];
      expect(right.values).toEqual(wrong.values);
      expect(right.missing.it?.replace(keys.field, '…')).toBe(
        wrong.missing.it?.replace('no such key', '…'),
      );
      const { tab } = await runner.open(`${site.origin}/data`);
      await vi.waitUntil(async () => (await runner.requests(tab)).length > 2, 20_000);
      const finds = async (text: string) =>
        (await runner.requests(tab, text)).filter((one) => 'found' in one).length;
      expect(await finds('Pratchett')).toBe(1);
      expect(await finds('tok-876')).toBe(0);
    });

    it('says where a page has its words from, and how to ask for it', async ({ runner }) => {
      const { tab, lines } = await runner.open(`${site.origin}/data`);
      expect(lines.join()).toContain('Good Omens');
      const find = async (text: string) =>
        (await runner.requests(tab, text)).filter(({ found }) => found);
      const [books, ...more] = await find('good omens');
      expect(more).toEqual([]);
      expect(books?.found).toEqual([
        { path: 'books[].title', value: 'Good Omens', beside: 'id, title, author[]' },
      ]);
      expect(books?.step).toBe(
        "get('/data/guarded?q=omens', { title: 'books[].title' }, { headers: { 'x-csrf': cookie('csrf'), 'x-app': 'web' } })",
      );
      // Also in the page itself, and in what came back for something that it sent.
      expect(await find('Paper Moon')).toMatchObject([
        { type: 'document', step: "get('/data', { name: 'shop-state.shop.name' })" },
      ]);
      const [post] = await find('changes something');
      expect(post).toMatchObject({
        ...{ method: 'POST', found: [{ path: 'made' }] },
        // The page does it each time that it opens, so it can't change much.
        step: "get('POST /data/post', { made: 'made' })",
      });
      // Also on a page that asks for a lot more after that.
      const many = await runner.open(`${site.origin}/data/many`);
      expect(await runner.requests(many.tab, 'Paper Moon')).toContainEqual(
        expect.objectContaining({ type: 'document', found: [expect.anything()] }),
      );
      // Also what it asked for ahead of time, and a number the way that the page shows it.
      const ahead = await runner.open(`${site.origin}/data/ahead`);
      const count = async () =>
        (await runner.requests(ahead.tab, '18,843')).find(({ type }) => type === 'other')?.step;
      expect(await vi.waitUntil(count, { timeout: 5000 })).toBe(
        "get('/data/count', { closed: 'closed' })",
      );
      // Nobody finds out by guessing.
      expect(await find('tok-87654321')).toEqual([]);
      expect(await find('tok-8')).toEqual([]);
    });
  });
}
