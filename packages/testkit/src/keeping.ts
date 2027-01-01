import type { Runner, RunnerHost } from '@matcha/core';
import { type Asking, writeAsking } from '@matcha/manifest';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: reading what is written on a page, and keeping how it was done. */
export function keepingContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} keeps what was done`, () => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `keeping-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    type Fields = Asking['fields'];
    const ask = (runner: Runner, path: string, fields: Fields) =>
      runner.get({ address: `${site.origin}/keeping${path}`, fields, headers: {} });
    const row = (...way: Fields[string]): Fields[string] => ['(li.tea)', true, ...way];
    /** The steps that it found, the best first. */
    const stepsFor = async (
      runner: Runner,
      path: string,
      values: Record<string, string>,
      seen: Record<string, string> = {},
    ) => {
      const { tab } = await runner.open(`${site.origin}/keeping${path}`);
      const worked = await runner.workOut(tab, values, seen);
      const steps = worked.ways.map(({ steps }) =>
        steps.map((step) =>
          step.do === 'get' ? writeAsking(step) : `${step.method} ${step.address}`,
        ),
      );
      return { ...worked, tab, steps };
    };

    it('reads what is written on a page, without opening it', async ({ runner }) => {
      const answer = await ask(runner, '/written?q=of', {
        name: row('(h3)', 0, '@text'),
        link: row('(h3 > a)', 0, '@href'),
        price: row('(.tea-price)', 0, '@text'),
        since: row('(time)', 0, '@datetime'),
        first: ['(li.tea)', 0, '(h3 > a)', 0, '@own'],
        cup: ['(li.tea)', 0, '(.cup)', 0, '@text'],
      });
      expect(answer.rows[0]).toEqual({
        ...{ name: 'Gyokuro of spring', link: `${site.origin}/keeping/tea/gyokuro` },
        ...{ price: '€ 24.50', since: '2026-01-02' },
      });
      expect(answer.rows).toHaveLength(4);
      expect(answer.values).toEqual({ first: 'Gyokuro spring', cup: null });
      expect(answer.missing.cup).toContain('(.cup)');
      expect(await runner.tabs()).toEqual([]);
    });

    it('says when a part of the page is not there, or can not be', async ({ runner }) => {
      const gone = await ask(runner, '/written?q=of', { name: ['(.sold-out)', true, '@text'] });
      expect(gone).toMatchObject({
        rows: [],
        missing: { name: 'Nothing on the page is (.sold-out).' },
      });
      const data = await ask(runner, '/api/teas', { name: ['(h1)', 0, '@text'] });
      expect(data.missing.name).toContain('The answer is data, and not a page');
      await expect(ask(runner, '/written', { name: ['(li..tea)', 0, '@text'] })).rejects.toThrow(
        '(li..tea) is not a CSS selector.',
      );
    });

    it('shows no key that is written there', async ({ runner }) => {
      const { values } = await ask(runner, '/written?q=of', { key: ['(p.key)', 0, '@text'] });
      expect(values.key).toMatch(/^Our key is \[hidden/);
    });

    it('says which part of a page has some words, and how to ask for it', async ({ runner }) => {
      const { tab } = await runner.open(`${site.origin}/keeping/written?q=of`);
      const [page] = (await runner.requests(tab, 'sencha of summer')).filter(({ found }) => found);
      expect(page?.found?.[0]).toMatchObject({ path: '(li.tea)[](h3 > a)' });
      expect(page?.step).toMatch(
        /^get\('\/keeping\/written\?q=of', \{ \w+: '\(li\.tea\)\[\]\(h3 > a\)' \}\)$/,
      );
    });

    it('names the parts of a page by what people wrote, and a row by its link', async ({
      runner,
    }) => {
      const { ways, steps } = await stepsFor(runner, '/built?q=of', { words: 'of' });
      expect(steps[0]?.[0]).toContain('(li[class*=-Card])[](p[class*=_told_])');
      expect(steps[0]?.[0]).not.toMatch(/e7bczt|1a/);
      const [first] = ways;
      const [get] = first?.steps ?? [];
      if (get?.do !== 'get') throw new Error('It found nothing.');
      // Next week it was built again.
      const { rows } = await ask(runner, '/built?q=of&week=7b', get.fields);
      expect(rows).toHaveLength(4);
      const says = Object.entries(rows[0] ?? {});
      expect(says[0]).toEqual(['title', 'Gyokuro of spring']);
      expect(Object.fromEntries(says)).toMatchObject({
        link: `${site.origin}/keeping/tea/gyokuro`,
        price: 'It costs € 24.50 for a small bag',
      });
    });

    it('asks where the answer came from, when a site sends someone to another host', async ({
      runner,
    }) => {
      const port = new URL(site.origin).port;
      const { tab } = await runner.open(`http://uji.tea.localhost:${port}/keeping/town?q=of`);
      const { ways } = await runner.workOut(tab, { words: 'of' }, {});
      expect(ways[0]?.steps).toMatchObject([{ address: '/keeping/written?q={words}' }]);
    });

    it('takes a list for a list, also when each picture in it is of its own kind', async ({
      runner,
    }) => {
      const { ways } = await stepsFor(runner, '/cards?q=card', { words: 'card' });
      expect(ways[0]?.sample.values).toEqual({});
      expect(ways[0]?.sample.rows[0]).toMatchObject({
        ...{ title: 'Tea card number 1', link: `${site.origin}/keeping/card/aaa` },
      });
    });

    it('names the columns of a table by its heads', async ({ runner }) => {
      const { ways, steps } = await stepsFor(runner, '/table?q=of', { words: 'of' });
      expect(steps[0]?.[0]).toContain("from: '(tbody.body > tr)[](> td:nth-child(2))'");
      const [get] = ways[0]?.steps ?? [];
      if (get?.do !== 'get') throw new Error('It found nothing.');
      const { rows } = await ask(runner, '/table?q=of', get.fields);
      expect(rows.map(({ link: _, ...rest }) => rest)).toEqual([
        { tea: 'Gyokuro of spring', from: 'Uji, Kyoto', price_each: '24.50' },
        { tea: 'Sencha of summer', from: 'Shizuoka', price_each: '9.00' },
        { tea: 'Hojicha of autumn', from: 'Kaga', price_each: '7.25' },
        { tea: 'Kukicha of winter', from: 'Uji, Kyoto', price_each: '6.00' },
      ]);
      expect(rows[0]?.link).toBe(`${site.origin}/keeping/tea/gyokuro`);
    });

    it('finds the question behind what a page shows', async ({ runner }) => {
      const { steps, ways, tab } = await stepsFor(runner, '/app?q=Of', { words: 'of' });
      expect(steps[0]).toEqual([
        "get('/keeping/api/teas?n=20&q={words}', { name: 'teas[].name', sold: 'teas[].sold' })",
      ]);
      expect(ways[0]?.sample.rows[0]).toEqual({ name: 'Gyokuro of spring', sold: '18843' });
      // It asked once more, about nonsense. And what a page sends by itself is nothing that anyone did.
      expect(
        site.seen.filter((one) => one.includes('/api/teas') && one.includes('zqxvkj')),
      ).toHaveLength(1);
      expect(steps.flat().join()).not.toContain('collect');
      expect(await runner.tabs()).toMatchObject([{ tab }]);
    });

    it('gives a list of each kind when one question finds all kinds of things', async ({
      runner,
    }) => {
      const { steps } = await stepsFor(runner, '/kinds?q=of', { words: 'of' });
      expect(steps[0]).toEqual([
        "get('/keeping/api/kinds?q={words}', { teas: { name: 'teas[].name', from: 'teas[].from' }, shops: { town: 'shops[].town', shop: 'shops[].shop' } })",
      ]);
      const fields = {
        'teas.name': ['teas', true, 'name'] satisfies Fields[string],
        'shops.shop': ['shops', true, 'shop'] satisfies Fields[string],
      };
      const both = await ask(runner, '/api/kinds?q=kaga', fields);
      expect(both.lists).toEqual({ teas: [], shops: [{ shop: 'House of Kaga' }] });
    });

    it('takes what is written when there is no data', async ({ runner }) => {
      const { steps, ways } = await stepsFor(runner, '/written?q=of', { words: 'of' });
      expect(steps).toHaveLength(1);
      const [step = ''] = steps[0] ?? [];
      expect(step).toMatch(/^get\('\/keeping\/written\?q=\{words\}', /);
      expect(step).toContain("link: '(li.tea)[](h3 > a)@href'");
      expect(step).toContain("price: '(li.tea)[](span.tea-price)'");
      expect(step).toContain("place: '(li.tea)[](span.place)'");
      // Not the names that change with each new version, and nothing that is on every page.
      expect(step).not.toMatch(/css-|mt-2|nav|foot|select/);
      expect(ways[0]?.sample.rows[1]).toMatchObject({ price: '€ 9.00', place: 'Shizuoka' });
    });

    it('takes the facts from a page about one thing, by what they are called', async ({
      runner,
    }) => {
      const { steps, ways } = await stepsFor(runner, '/tea/sencha', { tea: 'sencha' });
      expect(steps[0]?.[0]).toMatch(/^get\('\/keeping\/tea\/\{tea\}', /);
      expect(steps[0]?.[0]).toContain("comes_from: '(tr)[(th)=Comes from](td)'");
      const [{ sample: { values = {} } = {} } = {}] = ways;
      expect(values).toMatchObject({ comes_from: 'Shizuoka', costs: '€ 9.00' });
      // That is the same for every tea, so it says nothing about this one.
      expect(Object.values(values)).not.toContain('A small one');
      expect(Object.values(values)).not.toContain('We are open from nine to five');
    });

    it('finds what someone saw, wherever it is written', async ({ runner }) => {
      const seen = { name: 'Sencha of summer', sold: '1,204', from: 'Shizuoka' };
      const { ways } = await stepsFor(runner, '/tea/sencha', { tea: 'sencha' }, seen);
      expect(ways[0]?.sample.values).toEqual(seen);
      const [{ steps: [step] = [] } = {}] = ways;
      const again = step?.do === 'get' ? { ...step.fields } : {};
      const other = await ask(runner, '/tea/hojicha', again);
      expect(other.values).toEqual({ name: 'Hojicha of autumn', sold: '77', from: 'Kaga' });
    });

    it('finds a value by what it is called, because the next page has it in another place', async ({
      runner,
    }) => {
      const seen = {
        ...{ kind: 'gyo leaves', kind_link: `${site.origin}/keeping/kind/gyo`, from: 'Uji, Kyoto' },
        ...{ grower: 'House of gyokuro', taste: 'Like gyokuro', sold: '18,843 bags' },
      };
      const { ways, steps, another } = await stepsFor(
        ...[runner, '/leaf/gyokuro', { tea: 'gyokuro' }, seen],
      );
      for (const path of [
        ...["'(tr)[(td)=Kind](td:nth-child(2))(a)@href'", "'(dt)[@text=Grower](+ dd)'"],
        ...["'(p)[@own=Taste:](> a)'", "'(#week tr)[(td)=Sold](td:nth-child(2))'"],
      ]) {
        expect(steps[0]?.[0]).toContain(path);
      }
      expect(another).toEqual({ tea: 'sencha' });
      const [{ steps: [step] = [] } = {}] = ways;
      const again = step?.do === 'get' ? { ...step.fields } : {};
      const other = await ask(runner, '/leaf/kukicha', again);
      expect(other.values).toEqual({
        ...{ kind: 'kuk leaves', kind_link: `${site.origin}/keeping/kind/kuk`, from: 'Uji, Kyoto' },
        ...{ grower: 'House of kukicha', taste: 'Like kukicha', sold: '312 bags' },
      });
    });

    it('takes a number by the word beside it, and no other one that is the same', async ({
      runner,
    }) => {
      const seen = { open: '4', closed: '2', notes: '4' };
      const { steps } = await stepsFor(runner, '/shelf/gyokuro', { tea: 'gyokuro' }, seen);
      expect(steps[0]).toEqual([
        "get('/keeping/shelf/{tea}', { open: '(a)[@words=Open]@number', closed: '(a)[@words=Closed]@number', notes: '(p)[@words=notes]@number' })",
      ]);
      const said = (words: string): Fields[string] => [
        ...['(a)', { its: ['@words'], is: words }, '@number'],
      ];
      const notes: Fields[string] = ['(p)', { its: ['@words'], is: 'notes' }, '@number'];
      const fields = { open: said('Open'), closed: said('Closed'), notes };
      const { values } = await ask(runner, '/shelf/hojicha', fields);
      expect(values).toEqual({ open: '1,204', closed: '0', notes: '1,204' });
      expect((await ask(runner, '/shelf/kukicha', { notes })).values).toEqual({ notes: '1' });
    });

    it('takes the data that a page says it has', async ({ runner }) => {
      const { steps } = await stepsFor(runner, '/bag/sencha', { tea: 'sencha' });
      expect(steps[0]).toEqual([
        "get('/keeping/bag/{tea}.json', { from: 'bag.from', sold: 'bag.sold' })",
      ]);
      // That has nothing to do with this one.
      expect(site.seen.join()).not.toContain('/bag/all.json');
    });

    it('goes by what something is, and not by the color that it has now', async ({ runner }) => {
      const seen = { stock: 'Almost gone' };
      const { steps } = await stepsFor(runner, '/jar/sencha', { tea: 'sencha' }, seen);
      expect(steps[0]).toEqual(["get('/keeping/jar/{tea}', { stock: '(span.stock-sign)' })"]);
    });

    it('takes the right one of a few that are alike, also when some say nothing', async ({
      runner,
    }) => {
      const seen = { name: 'Sencha of summer', number: 'Tea no 2' };
      const { steps, ways } = await stepsFor(runner, '/written?q=of', { words: 'of' }, seen);
      // The name of the class is another one with each new version of the page.
      expect(steps[0]?.[0]).toContain("number: '(li.tea)[](span.tag)[1]'");
      expect(ways[0]?.sample.rows[3]).toEqual({ name: 'Kukicha of winter', number: 'Tea no 4' });
    });

    it('waits for a page that is not done yet', async ({ runner }) => {
      const { steps } = await stepsFor(runner, '/slow?q=of', { words: 'of' });
      expect(steps[0]).toEqual(["get('/keeping/api/teas?q={words}', { name: 'teas[].name' })"]);
    });

    it.for([
      ['', ''],
      [' as a copy of a request', '/copy'],
      [' as a piece of a file', '/piece'],
    ])('finds what someone sent%s, and does not send it again', async ([, how], { runner }) => {
      const { tab, lines } = await runner.open(`${site.origin}/keeping/app?q=of#${how}`);
      const ref = (label: string) =>
        new RegExp(`"${label}"[^\\n]*?\\[(e\\d+)\\]`).exec(lines.join('\n'))?.[1] ?? '';
      const said = () => site.seen.filter((one) => one.endsWith(`/api/say${how}`)).length;
      await runner.act(tab, { do: 'type', ref: ref('Note'), text: 'Hello tea', enter: false });
      await runner.act(tab, { do: 'click', ref: ref('Say it') });
      await vi.waitUntil(() => said() === 1);
      const { ways } = await runner.workOut(tab, { text: 'Hello tea' }, {});
      expect(ways).toHaveLength(1);
      expect(ways[0]?.steps).toMatchObject([
        {
          ...{ do: 'send', method: 'POST', address: `/keeping/api/say${how}` },
          body: { all: { note: '{text}', loud: false } },
        },
      ]);
      expect(said()).toBe(1);
    });

    /** Does some of it on a page, and then says what someone would keep of that. */
    const changed = async (
      runner: Runner,
      path: string,
      values: Record<string, string>,
      { texts = {}, press }: { texts?: Record<string, string>; press: string },
    ) => {
      const { tab, lines } = await runner.open(`${site.origin}/keeping${path}`);
      const ref = (label: string) =>
        new RegExp(`"${label}"[^\\n]*?\\[(e\\d+)\\]`).exec(lines.join('\n'))?.[1] ?? '';
      for (const [label, text] of Object.entries(texts)) {
        await runner.act(tab, { do: 'type', ref: ref(label), text, enter: false });
      }
      await runner.act(tab, { do: 'click', ref: ref(press) });
      const { ways, copied, sent } = await runner.workOut(tab, values, {});
      const all = await runner.requests(tab);
      const addressOf = (id: string) => all.find(({ request }) => request === id)?.url ?? '';
      return {
        ways: ways.map(({ steps }) => steps),
        copied,
        sent: sent.map((id) => addressOf(id).replace(`${site.origin}/keeping`, '')),
      };
    };

    it('does not take what a page had filled in about one thing for all others', async ({
      runner,
    }) => {
      const how = { texts: { Name: 'Sencha of 2027' }, press: 'Save' };
      const values = { tea: 'sencha', name: 'Sencha of 2027' };
      const { ways, copied } = await changed(runner, '/sign/sencha', values, how);
      // All else in there is of that one, so it comes from the page of each.
      const rest = { page: '/keeping/sign/{tea}' };
      expect(ways).toMatchObject([[{ body: { of: { all: { name: '{name}' } }, rest } }]]);
      expect(ways[0]?.[0]).not.toHaveProperty('body.of.all.from');
      expect(copied).toEqual([]);
      // This form comes empty for everyone, so there is nothing in it of that one.
      const said = { texts: { 'Your words': 'So good' }, press: 'Say it' };
      const words = { tea: 'sencha', text: 'So good' };
      expect(await changed(runner, '/sign/sencha', words, said)).toMatchObject({
        ways: [[{ address: '/keeping/sign/{tea}?say', body: { of: { all: { text: '{text}' } } } }]],
        copied: [],
      });
    });

    it('sees when an app sends all of a thing for one change', async ({ runner }) => {
      const values = { tea: 'sencha' };
      const all = await changed(runner, '/task/sencha', values, { press: 'Put away' });
      expect(all).toMatchObject({
        ways: [],
        copied: [{ names: ['name', 'from', 'price', 'sold'], isLeftOut: false }],
      });
      const part = await changed(runner, '/task/sencha', values, { press: 'Hide' });
      expect(part.copied).toMatchObject([{ names: ['price'], isLeftOut: true }]);
      expect(part.ways[0]).toMatchObject([
        { method: 'PATCH', body: { all: { id: '{tea}', done: true } } },
      ]);
      expect(part.ways[0]?.[0]).not.toHaveProperty('body.all.price');
    });

    it('still knows what a page said when the tab has gone on to the next one', async ({
      runner,
    }) => {
      const { tab } = await runner.open(`${site.origin}/keeping/jar/hojicha`);
      await runner.go(tab, `${site.origin}/keeping/shelf/hojicha`);
      const seen = { stock: 'Full', open: '1,204' };
      const { ways, unclear } = await runner.workOut(tab, { tea: 'hojicha' }, seen);
      expect(unclear).toEqual([]);
      expect(ways[0]?.steps.map(({ address }) => address).toSorted()).toEqual([
        ...['/keeping/jar/{tea}', '/keeping/shelf/{tea}'],
      ]);
    });

    it('says all that was sent, but not what only takes the browser on', async ({ runner }) => {
      const texts = { 'Your words': 'So good' };
      const values = { tea: 'sencha', text: 'So good' };
      const one = await changed(runner, '/say/sencha', values, { texts, press: 'Say it' });
      expect(one.sent).toEqual(['/api/say/sencha']);
      const two = await changed(runner, '/say/sencha', values, {
        texts,
        press: 'Say it and count',
      });
      expect(two.sent.toSorted()).toEqual(['/api/say/sencha', '/api/task/sencha']);
      // By itself, a form can be just what someone wanted to send.
      const form = await changed(runner, '/sign/sencha', values, { texts, press: 'Say it' });
      expect(form.sent).toEqual(['/sign/sencha?say']);
    });

    it('says that a site was too busy', async ({ runner }) => {
      const { ways, refused } = await stepsFor(runner, '/busy?q=matcha', { words: 'matcha' });
      expect(ways).toEqual([]);
      expect(refused).toMatchObject([{ why: 'The site answered 429.' }]);
    });
  });
}
