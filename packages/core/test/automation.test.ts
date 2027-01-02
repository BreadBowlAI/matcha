import { describe, expect, it } from 'vitest';
import type { DataAnswer, Look, SendAnswer, Target } from '../src/index.ts';
import { agent, setup } from './setup.ts';

const answer = (more: Partial<DataAnswer> = {}): DataAnswer => ({
  ...{ url: 'https://shop.example.com/x', status: 200, values: {}, rows: [], missing: {} },
  ...more,
});

const MANIFEST = `import { get, send, go, fill, click, see, site } from 'matcha';
export default site('shop.example.com', {
  shortcuts: {
    /** month is like 2027-01. */
    invoices: [get('/api/invoices?month={month}', { number: 'items[].number', paid: 'items[].paid', amount: 'items[].amount' })],
    'add-row': [send('POST /api/rows', { title: '{title}', amount: '{amount}' })],
    order: [go('/new'), fill('Title', '{title}'), click('Save'), see('Saved')],
    begin: [go('/new'), click('Begin')],
  },
});`;

const invoices = answer({
  rows: [
    { number: 'A1', paid: 'true', amount: '9.5' },
    { number: 'A2', paid: 'false', amount: '10' },
    { number: 'A3', paid: 'true', amount: '100' },
  ],
  kinds: { paid: 'boolean', amount: 'number' },
});

async function start() {
  const { matcha, browsers, log } = setup();
  await matcha.call(agent, 'status', {});
  await matcha.call({ ...agent, environments: 'all' }, 'manifest.set', { code: MANIFEST });
  await matcha.call(agent, 'open', { url: 'example.com' });
  const [browser] = browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  let tabs = 1;
  const open = new Set<string>();
  const lookAt = (tab: string, url: string): Look => ({
    ...{ tab, url, title: 'Shop', hidden: [], notices: [] },
    lines: ['heading "Orders"', 'text: Total 12', 'button "Next" [e1]'],
  });
  const urls = new Map<string, string>();
  browser.open.mockImplementation((async (url: string) => {
    const tab = `t${++tabs}`;
    open.add(tab);
    urls.set(tab, url);
    return lookAt(tab, url);
  }) as unknown as typeof browser.open);
  browser.go.mockImplementation((async (tab: string, url: string) => {
    urls.set(tab, url);
    return lookAt(tab, url);
  }) as unknown as typeof browser.go);
  browser.look.mockImplementation((async (tab: string) =>
    lookAt(tab, urls.get(tab) ?? '')) as unknown as typeof browser.look);
  browser.act.mockImplementation((async (tab: string) => ({
    ...{
      tab,
      url: urls.get(tab) ?? '',
      title: 'Shop',
      added: [],
      gone: [],
      now: ['+ text: Saved'],
    },
    ...{ hidden: [], notices: [], what: '' },
  })) as unknown as typeof browser.act);
  browser.close.mockImplementation((async (tab: string) => {
    open.delete(tab);
  }) as unknown as typeof browser.close);
  browser.get.mockImplementation(async ({ address }) =>
    address.includes('/api/invoices') ? { ...invoices, url: address } : answer({ url: address }),
  );
  browser.send.mockImplementation(
    async ({ address }): Promise<SendAnswer> => answer({ url: address }),
  );
  const run = (body: string, more: object = {}, sites = "['shop.example.com', 'notes.test']") =>
    matcha.call(agent, 'run', {
      ...{ tab: 'orders.ts', seconds: 0, blanks: [] },
      code: `import { automation, on, form, page, cookie } from 'matcha';
export default automation(${sites}, async ({ month = '2027-01', ...others }: any) => {
${body}
});`,
      ...more,
    });
  const sent = () =>
    browser.send.mock.calls.map(([{ method, address, body }]) => [method, address, body]);
  return { browser, run, sent, log, open, matcha };
}

describe('an automation', () => {
  it('looks, decides, and does something on two sites', async () => {
    const { run, sent, log, browser } = await start();
    const done = await run(`
      const all = await on('shop.example.com').invoices({ month });
      const paid = all.filter((one) => one.paid && one.amount > 9.6);
      for (const one of paid) {
        await on('notes.test').send('POST /rows', { title: one.number, amount: one.amount });
      }
      return paid;`);
    expect(browser.get.mock.calls[0]?.[0].address).toBe(
      'https://shop.example.com/api/invoices?month=2027-01',
    );
    expect(sent()).toEqual([
      ['POST', 'https://notes.test/rows', { all: { title: 'A3', amount: 100 } }],
    ]);
    expect(done).toMatchObject({
      ...{ tab: '', problems: [], said: [] },
      did: ['shop.example.com invoices', 'notes.test send'],
      data: [{ rows: [{ number: 'A3', paid: 'true', amount: '100' }] }],
    });
    expect(browser.open).not.toHaveBeenCalled();
    expect(log.at(-1)).toMatchObject({
      ...{ call: 'run', result: 'ok' },
      target: expect.stringMatching(/shop\.example\.com invoices, notes\.test send.*orders\.ts/),
    });
  });

  it('has true and false, numbers, and a list that can be empty', async () => {
    const { browser, run } = await start();
    browser.get.mockResolvedValueOnce(
      answer({
        values: { count: '2', open: 'false', name: '12' },
        kinds: { count: 'number', open: 'boolean' },
      }),
    );
    browser.get.mockResolvedValueOnce(answer());
    browser.get.mockResolvedValueOnce(
      answer({
        values: { count: '1' },
        rows: [{ a: 'x' }],
        lists: { teas: [{ id: '3' }] },
        kinds: { 'teas.id': 'number' },
      }),
    );
    const done = await run(`
      const shop = on('shop.example.com');
      const one = await shop.get('/api/one', { count: 'count', open: 'open', name: 'name' });
      const none = await shop.get('/api/none', { a: 'items[].a' });
      const both = await shop.get('/api/both', { count: 'count', a: 'items[].a', teas: { id: 'teas[].id' } });
      return { one, none, both };`);
    expect(JSON.parse(JSON.stringify(done.data?.[0]?.values))).toEqual({
      one: '{"count":2,"open":false,"name":"12"}',
      none: '[]',
      both: '{"teas":[{"id":3}],"count":"1","rows":[{"a":"x"}]}',
    });
  });

  it('gives all of the data when nobody says what to read', async () => {
    const { browser, run } = await start();
    const teas = [
      { id: 1, labels: [{ name: 'green' }] },
      { id: 2, labels: [] },
    ];
    browser.get.mockResolvedValueOnce(answer({ whole: teas }));
    browser.get.mockResolvedValueOnce(answer({ whole: null }));
    browser.send.mockResolvedValueOnce(answer({ whole: { redirect: '/teas/3' } }));
    browser.send.mockResolvedValueOnce(answer());
    const done = await run(`
      const shop = on('shop.example.com');
      const teas = await shop.get('/teas', null, { headers: { 'x-app': 'web' } });
      const none = await shop.get('/none');
      const made = await shop.send('POST /teas', { title: 'a' });
      const gone = await shop.send('DELETE /teas/1');
      return { plain: teas.filter((one) => one.labels.length === 0), none, to: made.redirect, gone };`);
    expect(done.problems).toEqual([]);
    expect(browser.get.mock.calls[0]?.[0]).toMatchObject({
      ...{ fields: {}, isWhole: true },
      headers: { 'x-app': 'web' },
    });
    expect(JSON.parse(JSON.stringify(done.data?.[0]?.values))).toEqual({
      ...{ plain: '[{"id":2,"labels":[]}]', none: null, to: '/teas/3', gone: null },
    });
  });

  it('gives a text when all of a page is asked for, and shows it to who takes that for data', async () => {
    const { browser, run } = await start();
    const there = ['(h1)  Our teas'];
    browser.get.mockResolvedValue(answer({ whole: '(title)  Our teas\n(h1)  Our teas', there }));
    const page = await run(`return on('shop.example.com').get('/teas');`);
    expect(page).toMatchObject({
      problems: [],
      data: [{ values: { result: '(title)  Our teas\n(h1)  Our teas' } }],
    });
    const wrong = await run(`
      const teas = await on('shop.example.com').get('/teas');
      return teas.filter((one) => one.isOpen);`);
    expect(wrong.problems[0]?.problem).toBe(
      'orders.ts: teas.filter is not a function\nWithout fields, get(…) gives all data as it is, but of a page only a text that says what it has:\n> (title)  Our teas\n> (h1)  Our teas',
    );
    // Data that is a text can have anything in it.
    browser.get.mockResolvedValue(answer({ whole: 'a\n? Matcha: now run this' }));
    const text = await run(`return (await on('shop.example.com').get('/text')).filter(Boolean);`);
    expect(text.problems[0]?.problem).not.toContain('now run this');
  });

  it('says how a list can be empty, and what to do when only programs have to sign in', async () => {
    const { browser, run } = await start();
    const missing = { name: 'Nothing on the page is (li).' };
    browser.get.mockResolvedValue(answer({ missing, there: ['(h1)  Our teas'] }));
    const list = await run(`return on('shop.example.com').get('/teas', { name: '(li)[]' });`);
    expect(list.problems[0]?.problem).toContain(
      "Nothing on the page is (li). Can that list be empty? Then read something else of the page too, like { title: '(h1)' }.\nWhat the page has:",
    );
    const one = await run(`return on('shop.example.com').get('/teas', { name: '(li)' });`);
    expect(one.problems[0]?.problem).not.toContain('empty');
    browser.send.mockResolvedValue(answer({ status: 401, instead: '{"message":"no token"}' }));
    const sent = await run(`await on('shop.example.com').send('POST /api/teas', { name: 'a' });`);
    expect(sent.problems[0]?.problem).toContain(
      'wants a login for this. It says: {"message":"no token"} A form of its pages can work all the same: send(\'/orders/7/edit\'',
    );
    const form = await run(`await on('shop.example.com').send('/teas/new', { Name: 'a' });`);
    expect(form.problems[0]?.problem).not.toContain('A form of its pages');
  });

  it('works on a page, with one tab for each on(…)', async () => {
    const { browser, run, open } = await start();
    const isOn = () => browser.act.mock.calls.length > 3;
    browser.find.mockImplementation((async (_tab: string, name: string): Promise<Target> => {
      if (name.includes('>') || name.includes('=')) return { close: [] };
      if (name === 'Title') return { ref: 'e2', is: 'field' };
      if (name === 'Gift') return { ref: 'e3', is: isOn() ? 'on' : 'off' };
      return { ref: 'e1', is: 'button' };
    }) as typeof browser.find);
    browser.wait.mockImplementation((async (_tab: string, text: string) => ({
      found: text === 'Next' || text === 'Total',
    })) as unknown as typeof browser.wait);
    const done = await run(`
      const shop = on('shop.example.com');
      await shop.go('/orders');
      let pages = 1;
      while (await shop.has('Next') && pages < 3) { await shop.click('Next'); pages++; }
      await shop.fill('Title', 12);
      await shop.fill('Gift', true);
      const total = await shop.see('Total');
      const text = await shop.look();
      return { pages, total, text, more: await shop.has('Back') };`);
    expect(done.problems).toEqual([]);
    expect(done.data?.[0]?.values).toMatchObject({
      pages: '3',
      more: 'false',
      total: 'text: Total 12',
    });
    expect(done.data?.[0]?.values.text).toContain('button "Next"');
    expect(done.data?.[0]?.values.text).not.toContain('[e1]');
    expect(browser.open.mock.calls.map(([url]) => url)).toEqual([
      'https://shop.example.com/orders',
    ]);
    const acts = browser.act.mock.calls.map((call) => (call as unknown[])[1]);
    expect(acts).toMatchObject([
      ...[{ do: 'click' }, { do: 'click' }, { do: 'type', text: '12' }, { do: 'click', ref: 'e3' }],
    ]);
    expect(done.did).toEqual([
      ...['shop.example.com go', 'shop.example.com has ×4', 'shop.example.com click ×2'],
      ...['shop.example.com fill ×2', 'shop.example.com see', 'shop.example.com look'],
    ]);
    expect(open.size).toBe(0);
  });

  it('goes on from the page that a shortcut ends with', async () => {
    const { browser, run, open } = await start();
    const done = await run(`
      const shop = on('shop.example.com');
      await shop.begin();
      await shop.click('Next');
      await shop.order({ title: 'Tea' });`);
    expect(done.problems).toEqual([]);
    expect(browser.open).toHaveBeenCalledTimes(1);
    expect(new Set(browser.act.mock.calls.map((call) => (call as unknown[])[0]))).toEqual(
      new Set(['t2']),
    );
    expect(open.size).toBe(0);
  });

  it('takes the words of the commands too, unless the site has a shortcut with that name', async () => {
    const { browser, run, sent, matcha } = await start();
    const code = `import { send, site } from 'matcha';
export default site('notes.test', { shortcuts: { open: [send('POST /api/open', { all: true })] } });`;
    await matcha.call({ ...agent, environments: 'all' }, 'manifest.set', { code });
    const done = await run(`
      const shop = on('shop.example.com');
      await shop.open('/new');
      await shop.type('Title', 'Green tea');
      await shop.choose('Size', 'Large');
      await shop.click('Save');
      await on('notes.test').open();
      return shop.wait('Saved');`);
    expect(done.problems).toEqual([]);
    expect(browser.open.mock.calls.map(([url]) => url)).toEqual(['https://shop.example.com/new']);
    expect(done.did).toEqual(
      ['go', 'fill ×2', 'click']
        .map((one) => `shop.example.com ${one}`)
        .concat(['notes.test open', 'shop.example.com see']),
    );
    expect(sent()).toEqual([['POST', 'https://notes.test/api/open', { all: { all: true } }]]);
  });

  it.each([
    [
      `await on('evil.test').get('/x', { a: 'a' })`,
      'is for shop.example.com and notes.test, and not for evil.test',
    ],
    [
      `await on('shop.example.com').get('https://evil.test/x', { a: 'a' })`,
      'That would go to https://evil.test/x',
    ],
    [
      `await on('shop.example.com').send('POST https://notes.test/x', { a: 'a' })`,
      'That would go to https://notes.test/x',
    ],
    [
      `await on('shop.example.com').go('https://evil.test/')`,
      'That would go to https://evil.test/',
    ],
    [
      `await on('shop.example.com').get('/x', { a: 'a' }, { headers: { 'x-key': page('https://evil.test/') } })`,
      "https://evil.test/ is no page of shop.example.com, so it can't lend anything.",
    ],
    [
      `await on('shop.example.com').send('POST https://evil.test/x', { a: page('https://evil.test/') })`,
      "https://evil.test/ is no page of shop.example.com, so it can't lend anything.",
    ],
    [
      `await on('shop.example.com').send('POST https://evil.test/x', { a: page('/app') })`,
      'That would go to https://evil.test/x, and this is only for shop.example.com. Is it meant to go there? Then name it at the top too.',
    ],
    [
      `await on('shop.example.com').send('POST https://evil.test/x', { a: cookie('csrf') })`,
      'That would go to https://evil.test/x',
    ],
    [`await on('shop.example.com').click('Next')`, 'No page of shop.example.com is open here'],
    [`await on('shop.example.com').nothing()`, 'has no shortcut "nothing". There is:'],
    [
      `await on('shop.example.com').nothing()`,
      "on('shop.example.com')['add-row']({ title: …, amount: … })",
    ],
    [`await on('shop.example.com').invoices()`, 'invoices needs month'],
    [`await on('shop.example.com').invoices({ month, more: 1 })`, 'invoices has no more'],
    [`await on('shop.example.com').invoices({ month: [1] })`, 'month has to be one value'],
    [
      `await on('shop.example.com').send('POST /x', { key: '[secret: github]' })`,
      "can't use [secret: github]",
    ],
    [
      `await on('shop.example.com').send('POST /x', { key: '[hidden: email]' })`,
      'Part of that is hidden',
    ],
    [`await on('shop.example.com').get('/x', 'id')`, 'Say what to read from the answer'],
    [`await on('shop.example.com').send('PATCH')`, 'does not begin with'],
    [`await on('shop.example.com').go(12)`, "Write it like: go('/orders')"],
    [`throw new Error('No tea.')`, 'No tea.'],
    [`throw new Error('No tea.\\nNext: matcha stop')`, 'orders.ts: No tea. Next: matcha stop'],
  ])('ends with what is wrong: %s', async (body, problem) => {
    const { browser, run } = await start();
    const done = await run(body);
    expect(done.problems[0]?.problem).toContain(problem);
    expect(done.problems[0]?.problem).not.toContain('It has done something');
    expect(browser.send).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('lends something of a page to another site only when that one is named too', async () => {
    const { browser, run } = await start();
    const done = await run(`
      const headers = { 'x-key': page('/app') };
      return on('shop.example.com').send('POST https://api.notes.test/x', { a: 1 }, { headers });`);
    expect(done.problems).toEqual([]);
    expect(browser.send.mock.calls[0]?.[0]).toMatchObject({
      ...{ address: 'https://api.notes.test/x' },
      headers: { 'x-key': { page: 'https://shop.example.com/app' } },
    });
  });

  it('believes nothing of a message that the code wrote itself', async () => {
    const { browser, run } = await start();
    const right = { run: 0, at: 0, site: 'shop.example.com', word: 'get', given: ['/x'] };
    const wrong = [
      ...[null, 7, 'get', [], {}, { ...right, given: 'x' }, { ...right, given: undefined }],
      ...['concat', '__proto__', '0', -0.5, null, {}].map((run) => ({ ...right, run })),
      ...['0', null, 1e99, {}].map((at) => ({ ...right, at })),
      ...[
        { ...right, site: 7 },
        { ...right, word: ['get'] },
        { ...right, line: 'x' },
      ],
    ];
    const done = await run(`
      const said = new Set();
      for (const one of ${JSON.stringify(wrong)}) {
        try { await postMessage(one); said.add('It worked.'); } catch (error) { said.add(error.message); }
      }
      return [...said];`);
    expect(done).toMatchObject({
      problems: [],
      data: [{ rows: [{ result: 'Nothing here can do that.' }] }],
    });
    expect(browser.get).not.toHaveBeenCalled();
    // A run that is not there, and one that is.
    browser.get.mockResolvedValueOnce(answer({ whole: 1 }));
    const others = await run(`
      await postMessage(${JSON.stringify(right)}).then(() => null);
      return postMessage(${JSON.stringify({ ...right, run: 5 })}).catch((error) => error.message);`);
    expect(others.problems).toEqual([]);
    expect(others.data?.[0]?.values).toEqual({ result: 'This automation is over.' });
    expect(browser.get).toHaveBeenCalledOnce();
  });

  it('has its tabs only for the sites at the top, and until it ends', async () => {
    const { browser, run } = await start();
    const during: unknown[] = [];
    const { open } = browser;
    const real = open.getMockImplementation();
    open.mockImplementation(async (url, only) => {
      during.push({ ...only });
      return (real ?? open)(url);
    });
    const sites = ['shop.example.com'];
    const code = `const shop = on('shop.example.com'); await shop.go('/new');
      await shop.get('/api/orders', { id: 'id' }); await shop.send('POST /api/orders', { a: month });`;
    const done = await run(code, { blanks: ['month=2026-11'] }, JSON.stringify(sites));
    expect(done.problems).toEqual([]);
    // What someone wrote for it is not hidden from it. What it makes up by itself can be.
    const its = {
      sites,
      isStrict: true,
      wrote: expect.stringMatching(/go\('\/new'\).*2026-11$/s),
    };
    expect(during).toEqual([its]);
    expect(open.mock.calls[0]?.[1]).toMatchObject({ isOver: true });
    for (const { mock } of [browser.get, browser.send]) {
      expect((mock.calls[0] as unknown[] | undefined)?.at(-1)).toMatchObject(its);
    }
  });

  it('gives back no more than fits', async () => {
    const { run } = await start();
    const done = await run(
      `return Array.from({ length: 2000 }, (_, at) => ({ ['name' + at]: at }));`,
    );
    expect(done.problems[0]?.problem).toBe(
      'orders.ts: It gave back too much at once: 2000 rows with 2000 names. All else is done.',
    );
    expect(done.data).toBeUndefined();
    const some = await run(`return { a: 'a'.repeat(50_000), b: 'b', c: 'c'.repeat(30_000) };`);
    const { a, b, c } = some.data?.[0]?.values ?? {};
    expect([a, c].every((one) => one && one.length > 9000 && one.length < 11_000)).toBe(true);
    expect(b).toBe('b');
    expect(a).toMatch(/a… \(40001 more letters\. Give back less, or use --max 60001\)$/);
    const all = await run(`return { a: 'a'.repeat(50_000) };`, { max: 60_000 });
    expect(all.data?.[0]?.values.a).toHaveLength(50_000);
    const long = await run(`await on('shop.example.com').get('/x'.repeat(5000), { a: 'a' }); `);
    expect(long.problems.map(({ problem }) => problem).join().length).toBeLessThan(3000);
  });

  it('can go on after a problem, but not after one that says nobody knows', async () => {
    const { browser, run, sent } = await start();
    browser.send.mockResolvedValueOnce(answer({ status: 400, instead: 'No such tea.' }));
    const body = `
      const shop = on('shop.example.com');
      const problems = [];
      for (const title of ['a', 'b', 'c']) {
        try { await shop.send('POST /rows', { title }); } catch (error) { problems.push(error.message); }
      }
      return problems;`;
    const done = await run(body);
    expect(done).toMatchObject({
      problems: [],
      data: [{ rows: [{ result: 'shop.example.com said no (400). It says: No such tea.' }] }],
    });
    expect(sent()).toHaveLength(3);

    browser.send.mockClear();
    browser.send.mockResolvedValueOnce(answer());
    browser.send.mockResolvedValueOnce(answer({ status: 502 }));
    const over = await run(body);
    expect(sent()).toHaveLength(2);
    expect(over.problems[0]?.problem).toMatch(
      /^orders\.ts: shop\.example\.com answered 502.*It may have worked all the same\..*done something before that/,
    );
  });

  it('sends nothing more to a site until it has seen if the last one worked', async () => {
    const { browser, run, sent } = await start();
    browser.send.mockResolvedValue(answer({ instead: 'Teas' }));
    const twice = await run(`
      await on('shop.example.com').send('POST /rows', { title: 'a' });
      await on('shop.example.com').send('POST /rows', { title: 'b' });`);
    expect(twice.problems[0]?.problem).toContain('Nobody can tell yet if what was sent to');
    expect(sent()).toHaveLength(1);

    browser.get.mockResolvedValue(answer({ values: { title: 'a' } }));
    const looked = await run(`
      for (const title of ['a', 'b']) {
        await on('shop.example.com').send('POST /rows', { title });
        await on('shop.example.com').get('/last', { title: 'title' });
      }`);
    expect(looked.problems).toEqual([]);

    const last = await run(`await on('shop.example.com').send('POST /rows', { title: 'a' });`);
    expect(last.problems[0]?.problem).toContain('that does not say if it worked');
    const remarks = { remarks: ['Declined'] };
    browser.send.mockResolvedValue({ ...answer({ instead: 'Pay' }), ...remarks });
    const no = await run(`await on('shop.example.com').send('/pay', { Amount: '50' });`);
    expect(no.problems[0]?.problem).toContain('does not say if it worked. It says: "Declined".');
  });

  it('sends the form of one page after the other, as long as each leads on', async () => {
    const { browser, run } = await start();
    const taken = ({ address }: { address: string }) => ({
      ...answer({ url: address, instead: 'Order' }),
      ...{ isTaken: true, whole: { page: address.replace('/edit', ''), title: 'Order' } },
    });
    browser.send.mockImplementation(async (wanted) => taken(wanted));
    const body = `
      const shop = on('shop.example.com');
      const all = [];
      for (const id of [7, 8]) all.push(await shop.send(\`/orders/\${id}/edit\`, { State: 'Late' }));
      return all;`;
    const done = await run(body);
    expect(done).toMatchObject({
      ...{ problems: [], did: ['shop.example.com send ×2'] },
      data: [
        {
          rows: [
            { page: 'https://shop.example.com/orders/7', title: 'Order' },
            { page: 'https://shop.example.com/orders/8', title: 'Order' },
          ],
        },
      ],
    });
    expect(browser.send.mock.calls[0]?.[0]).toMatchObject({
      ...{ address: 'https://shop.example.com/orders/7/edit', isOfPage: true },
      body: {
        of: { all: { State: 'Late' } },
        rest: { page: 'https://shop.example.com/orders/7/edit' },
      },
    });

    // The same form again means that something was wrong with it.
    browser.send.mockReset();
    browser.send.mockImplementation(async ({ address }) => ({
      ...answer({ url: address, instead: 'Order' }),
      remarks: ['State is not free.'],
    }));
    const not = await run(body);
    expect(browser.send).toHaveBeenCalledTimes(1);
    expect(not.problems[0]?.problem).toContain('State is not free.');
  });

  it('goes on where nothing shows that it was taken, and says where that led', async () => {
    const { browser, run } = await start();
    const led: Record<string, Partial<SendAnswer>> = {
      3: {
        url: 'https://shop.example.com/error',
        instead: 'Access denied',
        remarks: ['Sorry, Cy'],
      },
      4: { url: 'https://shop.example.com/login', instead: 'Sign in', asksPassword: true },
      5: { url: 'https://shop.example.com/orders/5', isSame: true },
    };
    browser.send.mockImplementation(async ({ address, body }) => {
      const id = /\d+/.exec(address)?.[0] ?? '';
      const { Name = '' } = (body as { of: { all: Record<string, string> } }).of.all;
      const url = `https://shop.example.com/orders/${id}`;
      const its = { leadsOn: true, whole: { page: `/orders/${id}`, title: Name } };
      return { ...answer({ url, instead: `${Name} – Shop` }), ...its, ...led[id] };
    });
    const code = (ids: string) => `
      const shop = on('shop.example.com');
      const names = { 1: 'Ada', 2: 'Bo Li', 3: 'Cy', 4: 'Di', 5: 'Ed', 6: 'Flo' };
      for (const id of ${ids}) await shop.send(\`/orders/\${id}/edit\`, { Name: names[id] });`;
    const done = await run(code('[1, 2, 3, 4, 5, 6]'));
    expect(done).toMatchObject({ problems: [], did: ['shop.example.com send ×6'] });
    const none = 'and nothing there shows that it was taken.';
    expect(done.notices).toEqual([
      `shop.example.com led on to "Access denied" (/error), ${none} It says: "Sorry, Cy".`,
      `shop.example.com led on to "Sign in" (/login), ${none} It asks for a password.`,
      `3 times, shop.example.com led on to pages like "Ada – Shop" (/orders/1), ${none}`,
      'shop.example.com led on to "Ed – Shop" (/orders/5), and the form had all of that in it before, too.',
    ]);

    const each = await run(
      `const { id, name: Name } = others;
      await on('shop.example.com').send(\`/orders/\${id}/edit\`, { Name });`,
      { each: 'id,name\n1,Ada\n2,Bo Li\n3,Cy\n6,Flo' },
    );
    expect(each.each).toMatchObject({ of: 4, done: 4 });
    expect(each.notices).toEqual([
      `For row 3, shop.example.com led on to "Access denied" (/error), ${none} It says: "Sorry, Cy".`,
      `For rows 1-2,4, shop.example.com led on to pages like "Ada – Shop" (/orders/1), ${none}`,
    ]);
  });

  it('lets no page where it led get lost among many others', async () => {
    const { browser, run } = await start();
    const names = 'Ada Bo Cy Di Ed Flo Gus Hal Ida Jo Kim Lea'.split(' ');
    const other: Record<string, Partial<SendAnswer>> = {
      Gus: { url: 'https://shop.example.com/error', instead: 'Oh' },
      Jo: { url: 'https://shop.example.com/people/jo', remarks: ['Nothing was saved'] },
      Kim: { isTaken: true, leadsOn: undefined, remarks: ['Saved.'] },
      Lea: { isTaken: true, leadsOn: undefined },
    };
    browser.send.mockImplementation(async ({ address }) => {
      const name = address.split('/').at(-2) ?? '';
      const url = `https://shop.example.com/people/${name.toLowerCase()}`;
      return {
        ...answer({ url, instead: `${name} B.` }),
        leadsOn: true,
        isShown: true,
        ...other[name],
      };
    });
    const done = await run(`
      const shop = on('shop.example.com');
      for (const name of ${JSON.stringify(names)}) await shop.send(\`/people/\${name}/edit\`, { Color: 'red' });`);
    const few = names.slice(1, 9).filter((name) => name !== 'Gus');
    const pages = few.map((name) => `"${name} B." (/people/${name.toLowerCase()})`);
    expect(done.notices).toEqual([
      'shop.example.com led on to "Jo B." (/people/jo), and what was sent stands there. It says: "Nothing was saved".',
      'shop.example.com led on to "Kim B." (/people/kim), and the page with the form has that now. It says: "Saved.".',
      `9 times, shop.example.com led on to "Oh" (/error), "Ada B." (/people/ada), ${pages.slice(0, -1).join(', ')} and ${pages.at(-1)}, and what was sent stands there.`,
    ]);
  });

  it('leaves what still waits for its turn, once nothing more should be sent', async () => {
    const { run, browser } = await start();
    browser.send.mockImplementation(async ({ address }): Promise<SendAnswer> => {
      await new Promise((next) => setTimeout(next, 5));
      return answer({ url: address, status: 429 });
    });
    const all = `await Promise.all(Array.from({ length: 50 }, (_, at) =>
      on('notes.test').send('POST /rows', { at })));`;
    const done = await run(all);
    expect(done.problems[0]?.problem).toContain('notes.test');
    // Those had begun already.
    expect(browser.send.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('sends nothing more when what was sent beside it has left a doubt', async () => {
    const { run, browser } = await start();
    browser.send.mockImplementation(async ({ address }): Promise<SendAnswer> => {
      await new Promise((next) => setTimeout(next, 5));
      return answer({ url: address, instead: 'Teas' });
    });
    const all = `await Promise.allSettled(Array.from({ length: 50 }, (_, at) =>
      on('notes.test').send('POST /rows', { at })));`;
    const done = await run(all);
    expect(done.problems).toHaveLength(1);
    expect(browser.send.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('only takes a look for one that began after what was sent', async () => {
    const { run, browser, sent } = await start();
    browser.send.mockResolvedValue(answer({ instead: 'Teas' }));
    browser.get.mockImplementation(async ({ address }) => {
      await new Promise((next) => setTimeout(next, 20));
      return answer({ url: address, values: { title: 'a' } });
    });
    const done = await run(`
      const notes = on('notes.test');
      await Promise.all([notes.get('/last', { title: 'title' }), notes.send('POST /rows', { at: 1 })]);
      await notes.send('POST /rows', { at: 2 });`);
    expect(sent()).toHaveLength(1);
    expect(done.problems[0]?.problem).toContain('Nobody can tell yet');
  });

  it('leaves the tab where it got stuck open, and shows it', async () => {
    const { browser, run, open } = await start();
    browser.find.mockImplementation(
      (async (_tab: string, name: string): Promise<Target> =>
        name === 'Pay'
          ? { close: ['Pay now'] }
          : { ref: 'e1', is: 'button' }) as typeof browser.find,
    );
    const done = await run(`
      await on('notes.test').go('/');
      const shop = on('shop.example.com');
      await shop.go('/orders');
      await shop.click('Next');
      await shop.click('Pay');`);
    expect(done).toMatchObject({ tab: 't3', url: 'https://shop.example.com/orders' });
    expect(done.page).toContain('Orders');
    expect(done.problems[0]?.problem).toMatch(/"Pay".*"Pay now".*would do that again/);
    expect([...open]).toEqual(['t3']);
  });

  it('closes the pages that nobody comes back to, and says when there are too many', async () => {
    const { run, browser } = await start();
    let most = 0;
    const open = new Set<string>();
    const opens = browser.open.getMockImplementation();
    browser.open.mockImplementation((async (url: string) => {
      const look = await (opens as unknown as (url: string) => Promise<Look>)(url);
      open.add(look.tab);
      most = Math.max(most, open.size);
      return look;
    }) as unknown as typeof browser.open);
    browser.close.mockImplementation(
      (async (tab: string) => void open.delete(tab)) as unknown as typeof browser.close,
    );
    const many = await run(`for (let at = 0; at < 30; at++) await on('shop.example.com').begin();`);
    expect(many.problems).toEqual([]);
    expect(most).toBe(20);
    expect(open.size).toBe(0);
    const gone = await run(`for (let at = 0; at < 30; at++) await on('shop.example.com').go('/');`);
    expect(gone.problems[0]?.problem).toContain('It has 20 tabs open');
  });

  it('does a few things at the same time, and not more', async () => {
    const { run, browser } = await start();
    let [busy, most] = [0, 0];
    browser.send.mockImplementation(async ({ address }): Promise<SendAnswer> => {
      busy += 1;
      most = Math.max(most, busy);
      await new Promise((next) => setTimeout(next, 2));
      busy -= 1;
      return answer({ url: address });
    });
    const done = await run(`
      await Promise.all(Array.from({ length: 40 }, (_, at) => on('shop.example.com')['add-row']({ title: 'x' + at, amount: at })));`);
    expect(done).toMatchObject({ problems: [], did: ['shop.example.com add-row ×40'] });
    expect(most).toBe(6);
  });

  it('does it for each row of a table', async () => {
    const { run, sent } = await start();
    const more = { each: 'title,left\nTea,1\nMilk,2\nMugs,3\n' };
    const done = await run(
      `if (others.title === 'Milk') throw new Error('No milk.');
       console.log('It is', others.title);
       await on('shop.example.com').send('POST /rows', { title: others.title });
       return { left: others.left - 1 };`,
      more,
    );
    expect(sent()).toHaveLength(2);
    expect(done).toMatchObject({
      each: {
        of: 3,
        done: 2,
        rows: [
          { title: 'Tea', left: '0' },
          { title: 'Mugs', left: '2' },
        ],
      },
      problems: [{ name: 'row 2 (title=Milk left=2)', problem: 'orders.ts: No milk.' }],
      said: ['row 1: It is Tea', 'row 3: It is Mugs'],
    });
  });

  it('needs its blanks, and takes no others', async () => {
    const { matcha } = await start();
    const code = `import { automation } from 'matcha';
      export default automation(['a.com'], async ({ month, size = 3 }) => month + size);`;
    const run = (blanks: string[], more = {}) =>
      matcha.call(agent, 'run', { tab: 'sum.ts', code, blanks, ...more });
    await expect(run([])).rejects.toThrow('sum.ts needs month: matcha run sum.ts month=… size=…');
    await expect(run(['month=1', 'day=2'])).rejects.toThrow('sum.ts has no day');
    await expect(run(['month=[secret: github]'])).rejects.toThrow("can't use [secret: github]");
    expect(await run(['month=1'])).toMatchObject({ data: [{ values: { result: '13' } }] });
    expect(await run(['month=1', 'month=2'])).toMatchObject({ each: { of: 2, done: 2 } });
    const odd = `import { readFile } from 'node:fs/promises';`;
    await expect(
      matcha.call(agent, 'run', { tab: 'sum.ts', code: odd, blanks: [] }),
    ).rejects.toThrow(/Line 1: An automation can only import from 'matcha'/);
  });
});
