import type { Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: using what only a page of the site has, without showing it. */
export function lendingContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} borrows from a page`, () => {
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
      .extend('shop', ({}) => `s${++count}`)
      .extend('runner', async ({ shop }, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `lending-${shop}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    const KEY = /pK8sW2xZ7bN4vQ9tJ3mP/;
    type Wanted = Parameters<Runner['get']>[0];
    const pageOf = (shop: string, at = '') => `${site.origin}/lending/shops?shop=${shop}&at=${at}`;
    /** A search that says the key in three places. */
    const search = (shop: string, page: string, at = site.origin): Wanted => {
      const params = { all: { apiKey: { page }, query: 'Tea' } };
      return {
        ...{ method: 'POST', address: `${at}/lending/find` },
        query: { shop, api_key: { page } },
        headers: { 'x-api-key': { page } },
        body: { all: { requests: [{ all: { params: { written: 'form', of: params } } }] } },
        fields: { name: ['hits', true, 'name'], from: ['from'] },
      };
    };
    const rows = [{ name: 'Tea & Co' }, { name: 'Tea time' }];
    const opened = (shop: string) =>
      site.seen.filter((one) => one.startsWith(`GET /lending/shops?shop=${shop}&`)).length;
    const asked = (shop: string, what: string) =>
      [...site.seen, ...other.seen].filter(
        (one) => one.startsWith(`POST /lending/${what}`) && one.includes(`shop=${shop}`),
      ).length;

    it('opens it once, out of sight, and remembers what it sends', async ({ runner, shop }) => {
      const wanted = search(shop, pageOf(shop));
      const several = await Promise.all([runner.get(wanted), runner.get(wanted)]);
      for (const answer of [...several, await runner.get(wanted)]) {
        expect(answer).toEqual({
          ...{ url: `${site.origin}/lending/find`, status: 200, missing: {}, rows },
          values: { from: site.origin },
        });
      }
      expect(opened(shop)).toBe(1);
      expect(await runner.tabs()).toEqual([]);
    });

    it('asks another host as the page that asks there, and without any cookies', async ({
      runner,
      shop,
    }) => {
      await runner.open(`${other.origin}/data`);
      const wanted = search(shop, pageOf(shop, other.origin), other.origin);
      const fields: Wanted['fields'] = { ...wanted.fields, cookie: ['cookie'] };
      expect(await runner.get({ ...wanted, fields })).toMatchObject({
        ...{ status: 200, rows, values: { from: site.origin, cookie: '' } },
      });
    });

    it('looks again when the site does not know it any more', async ({ runner, shop }) => {
      const wanted = search(shop, pageOf(shop));
      expect((await runner.get(wanted)).status).toBe(200);
      await fetch(`${site.origin}/lending/change?shop=${shop}`);
      expect((await runner.get(wanted)).status).toBe(200);
      expect(opened(shop)).toBe(2);
      // A page that lends something wrong is not asked for ever.
      const odd = { ...wanted, query: { shop, api_key: 'nobody' } };
      expect(await runner.get(odd)).toMatchObject({ status: 403 });
      expect(opened(shop)).toBeLessThan(5);
    });

    it('never sends anything twice, whatever comes back', async ({ runner, shop }) => {
      const page = pageOf(shop);
      const save = () =>
        runner.send({
          ...{ method: 'POST', address: `${site.origin}/lending/save?shop=${shop}` },
          ...{ headers: { 'x-api-key': { page } }, fields: { saved: ['saved'] } },
        });
      expect(await save()).toMatchObject({ status: 201, values: { saved: 'yes' } });
      await fetch(`${site.origin}/lending/change?shop=${shop}`);
      expect(await save()).toMatchObject({ status: 403 });
      expect(asked(shop, 'save')).toBe(2);
      // It is asked for a new one, but only when someone wants to send it again.
      expect(await save()).toMatchObject({ status: 201 });
      expect([asked(shop, 'save'), opened(shop)]).toEqual([3, 2]);
    });

    it('opens one page for all that only want a header of it', async ({ runner, shop }) => {
      const headers = { 'x-api-key': { page: pageOf(shop) } };
      const there = (what: string) => `${site.origin}/lending/${what}?shop=${shop}`;
      const count = { address: there('count'), headers, fields: { count: ['count'] } };
      const save = { method: 'POST' as const, address: there('save'), headers, fields: {} };
      expect((await runner.get(count)).values).toEqual({ count: '3' });
      expect(await runner.send(save)).toMatchObject({ status: 201 });
      expect(opened(shop)).toBe(1);
    });

    it('borrows again after someone did something, because that can be signing in', async ({
      runner,
      shop,
    }) => {
      const headers = { 'x-api-key': { page: pageOf(shop) } };
      const address = `${site.origin}/lending/count?shop=${shop}`;
      const count = () => runner.get({ address, headers, fields: { count: ['count'] } });
      await count();
      await count();
      expect(opened(shop)).toBe(1);
      const { tab, lines } = await runner.open(`${site.origin}/lending/login`);
      const [, ref = ''] = /"Password"[^\n]*?\[(e\d+)\]/.exec(lines.join('\n')) ?? [];
      await runner.act(tab, { do: 'type', ref, text: 'another one', enter: false });
      await count();
      expect(opened(shop)).toBe(2);
    });

    it('asks for nothing when the page does not send that', async ({ runner, shop }) => {
      const wanted = search(shop, `${site.origin}/data`);
      await expect(runner.get(wanted)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: `/data does not send api_key and x-api-key and requests.0.params.apiKey to ${site.host}/lending/find when it opens.`,
        next: `open ${site.host}/data`,
      });
      await expect(runner.get(search(shop, `${site.origin}/lending/mine`))).rejects.toThrow(
        'It leads to /lending/login, so maybe someone has to sign in.',
      );
      // It is the page that says where it can go.
      await expect(runner.get(search(shop, pageOf(shop), other.origin))).rejects.toThrow(
        `to ${other.host}/lending/find when it opens`,
      );
      expect(asked(shop, 'find')).toBe(1);
    });

    it('says how to do it, and never what the key is', async ({ runner, shop }) => {
      const { tab, lines } = await runner.open(pageOf(shop, other.origin));
      await runner.wait(tab, 'Found 3', 5000);
      const page = `page('/lending/shops?shop=${shop}&at=${other.origin}')`;
      const all = (await runner.requests(tab, 'paper moon')).filter((one) => one.found);
      expect(all).toMatchObject([
        {
          step: `get('POST ${other.origin}/lending/find', { name: 'hits[].name' }, { query: { shop: '${shop}', api_key: ${page} }, headers: { 'x-api-key': ${page} }, body: { requests: [{ index: 'shops', params: form({ apiKey: ${page}, query: '' }) }] } })`,
        },
      ]);
      // Data in an address is easier to read, and to fill in, as data.
      const [counted] = (await runner.requests(tab, '3')).filter(({ url }) =>
        url.includes('count'),
      );
      expect(counted?.step).toContain(`filter: json({ in: 'Paris' })`);
      // What was sent because of a click can have changed something.
      const save = async (tab: string, lines: string[]) => {
        const ref = /"Save"[^\n]*?\[(e\d+)\]/.exec(lines.join('\n'))?.[1] ?? '';
        await runner.act(tab, { do: 'click', ref });
        const all = await runner.requests(tab, 'lending/save');
        return all.find((one) => one.url.includes('lending/save'));
      };
      const mine = pageOf(shop, site.origin);
      const own = await runner.open(mine);
      await runner.wait(own.tab, 'Found 3', 5000);
      const saved = await save(own.tab, own.lines);
      expect(saved?.step).toBe(
        `send('POST /lending/save?shop=${shop}', null, { headers: { 'x-api-key': page('${mine.slice(site.origin.length)}') } })`,
      );
      // This page sends it only to the other host when it opens.
      expect((await save(tab, lines))?.why_not).toMatch(
        /^Something in it is hidden, and no page here/,
      );
      expect(JSON.stringify([all, counted, saved, lines])).not.toMatch(KEY);
      const key: Wanted['fields'] = { key: ['apiKey'], count: ['count'] };
      const { values } = await runner.get({
        ...{ address: `${other.origin}/lending/count?shop=${shop}`, fields: key },
        headers: { 'x-api-key': { page: pageOf(shop, other.origin) } },
      });
      expect(values).toEqual({ count: '3', key: expect.stringMatching(/^\[hidden h\d+/) });
    });
  });
}
