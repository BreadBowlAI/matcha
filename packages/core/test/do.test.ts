import { describe, expect, it } from 'vitest';
import type { DataAnswer, SendAnswer, Target } from '../src/ports.ts';
import { agent, setup } from './setup.ts';

const answer = (more: Partial<DataAnswer> = {}): DataAnswer => ({
  ...{ url: 'https://tea.example.com/x', status: 200, values: {}, rows: [], missing: {} },
  ...more,
});

/** A site that says which version each tea has, and takes a new price only together with that. */
async function start(url = 'https://tea.example.com/list') {
  const { matcha, browsers, log } = setup();
  await matcha.call(agent, 'open', { url });
  const [browser] = browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  browser.tabs.mockResolvedValue([{ tab: 't1', url, title: 'Teas' }]);
  let [busy, most] = [0, 0];
  const takesTime = async () => {
    busy += 1;
    most = Math.max(most, busy);
    await new Promise((done) => setTimeout(done, 2));
    busy -= 1;
  };
  browser.get.mockImplementation(async ({ address }) => {
    await takesTime();
    return answer({ url: address, values: { version: `v${/\d+$/.exec(address)?.[0]}` } });
  });
  browser.send.mockImplementation(async ({ address }): Promise<SendAnswer> => {
    await takesTime();
    return answer({ url: address });
  });
  const run = (steps: string[], more: object = {}) =>
    matcha.call(agent, 'do', { tab: 'tea.example.com', steps, seconds: 0, ...more });
  const sent = () =>
    browser.send.mock.calls.map(([{ method, address, body }]) => [method, address, body]);
  return { browser, run, sent, log, most: () => most };
}

const GET = "get('/api/teas/{id}', { version: 'tea.version' })";
const PUT = "send('PUT /api/teas/{id}', { price: number('{price}'), version: '{version}' })";
const put = (id: number, price: number) => [
  'PUT',
  `https://tea.example.com/api/teas/${id}`,
  { all: { price: { number: `${price}` }, version: `v${id}` } },
];

describe('asking the site itself in "do"', () => {
  it('asks and tells without a page, and what one step reads the next one can use', async () => {
    const { browser, run, sent, log } = await start();
    const done = await run(
      [GET, PUT].map((step) => step.replace('{id}', '7').replace('{price}', '4')),
    );
    expect(sent()).toEqual([put(7, 4)]);
    expect(done).toMatchObject({
      ...{ tab: '', problems: [], not_done: [], data: [{ values: { version: 'v7' } }] },
      did: [
        'get:https://tea.example.com/api/teas/7',
        'send:PUT https://tea.example.com/api/teas/7 (200)',
      ],
    });
    expect(browser.open).not.toHaveBeenCalled();
    expect(log.at(-1)).toMatchObject({ call: 'do', result: 'ok' });
  });

  it('asks at the site of the tab, and leaves the tab as it is', async () => {
    const { browser, run } = await start('http://localhost:3000/teas');
    await run(["get('/api/all', { n: 'n' })"], { tab: 't1' });
    expect(browser.get.mock.calls[0]?.[0].address).toBe('http://localhost:3000/api/all');
    expect(browser.close).not.toHaveBeenCalled();
  });

  it('fills in on a page what it has read before', async () => {
    const { browser, run } = await start();
    browser.find.mockImplementation(
      (async (_tab: string, name: string): Promise<Target> =>
        name === 'Version' ? { ref: 'e2', is: 'field' } : { close: [] }) as typeof browser.find,
    );
    const done = await run([GET.replace('{id}', '7'), 'Version={version}', 'go:/{done}'], {
      tab: 't1',
    });
    expect(done.problems).toEqual([]);
    expect(browser.act.mock.calls.map(([, action]: unknown[]) => action)).toEqual([
      { do: 'type', ref: 'e2', text: 'v7', enter: false },
    ]);
    // Nothing has read that one, and then it is only what someone typed.
    expect(browser.go).toHaveBeenCalledWith('t1', '/{done}');
  });

  it('does not ask or tell anything when something is wrong with a step', async () => {
    const { browser, run } = await start();
    const wrong: [string[], string, object?][] = [
      [[PUT], 'Nothing says what goes in {id} and {price} and {version}.'],
      [
        [GET.replace('{id}', '7'), PUT],
        'Nothing says what goes in {price}.'.replace('{price}', '{id} and {price}'),
      ],
      [["send('PUT https://other.test/x')"], 'https://other.test/x is not on example.com'],
      [["get('https://tea.example.com.evil.test/x', { a: 'a' })"], 'is not on example.com'],
      [
        ["send('PUT /x', { key: '[secret: github]' })"],
        "stands for a secret, and that can't be in here",
      ],
      [['send:PUT /x'], `Write it like: send('PUT /api/teas/{id}'`],
      [['get:/x'], `Write it like: get('/api/teas/{id}'`],
      [["send('PUT /x', { price: 4 )"], 'put "…" around the whole step'],
      [["get('/all', { id: 'teas[].id' })", "send('DELETE /{id}')"], 'it could be any of them'],
      [[GET], 'leave out --want', { each: 'id\n7', want: ['version=v7'] }],
      [[GET, PUT], 'Nothing in the table is called {price}', { each: 'id\n7' }],
      [[GET, PUT], 'Row 2: price has to be a number', { each: 'id,price\n7,4\n8,cheap' }],
    ];
    for (const [steps, problem, more] of wrong) {
      await expect(run(steps, more), steps.join(' ')).rejects.toThrow(problem);
    }
    expect(browser.get).not.toHaveBeenCalled();
    expect(browser.send).not.toHaveBeenCalled();
  });

  it('goes nowhere else, also when the site itself says so', async () => {
    const { browser, run } = await start();
    browser.get.mockResolvedValueOnce(answer({ values: { next: 'https://evil.test/take' } }));
    const done = await run(["get('/a', { next: 'next' })", "send('POST {next}', { a: 1 })"]);
    expect(done.problems[0]?.problem).toBe(
      'That would go to https://evil.test/take, and this is only for example.com.',
    );
    expect(browser.send).not.toHaveBeenCalled();
  });

  it('needs a site to ask', async () => {
    const { run } = await start('about:blank');
    await expect(run(["get('/a', { a: 'a' })"], { tab: 't1' })).rejects.toThrow(
      'This tab has no page of a site yet',
    );
  });
});

describe('asking the site itself for a whole table', () => {
  const ids = Array.from({ length: 20 }, (_, at) => at + 1);
  const each = ['id,price', ...ids.map((id) => `${id},${id * 2}`)].join('\n');

  it('needs no page, and no column for what a step reads', async () => {
    const { browser, run, sent, most, log } = await start();
    const done = await run([GET, PUT], { each });
    expect(sent().toSorted()).toEqual(ids.map((id) => put(id, id * 2)).toSorted());
    expect(sent()[0]).toEqual(put(1, 2));
    expect(most()).toBe(6);
    expect(browser.open).not.toHaveBeenCalled();
    expect(done).toMatchObject({ problems: [], notices: [], each: { of: 20, done: 20 } });
    expect(done.each?.rows[2]).toEqual({ id: '3', price: '6', version: 'v3' });
    expect(log.at(-1)?.target).toContain('for id, price');
  });

  it('tries no other one when the first one does not work', async () => {
    const { browser, run, sent } = await start();
    browser.send.mockResolvedValueOnce(answer({ status: 422, instead: 'No such price' }));
    const done = await run([GET, PUT], { each });
    expect(sent()).toHaveLength(1);
    expect(done.problems[0]?.problem).toMatch(
      /said no \(422\).* It says: No such price This was the first of 20, so the others were not tried\.$/,
    );
    expect(done.each).toBeUndefined();
  });

  it('opens a page for each when a step needs one, and closes it', async () => {
    const { browser, run } = await start();
    let last = 1;
    const page = (tab: string) => ({
      ...{ tab, url: 'https://tea.example.com/', title: 'Tea', hidden: [], notices: [] },
      lines: ['"Saved"'],
    });
    browser.open.mockImplementation(async () => page(`t${++last}`));
    browser.look.mockImplementation((async (tab: string) =>
      page(tab)) as unknown as typeof browser.look);
    const done = await run([GET, 'go:/teas/{version}', 'see:Saved'], { each: 'id\n1\n2\n3' });
    expect(done.each).toMatchObject({ of: 3, done: 3 });
    expect(browser.go.mock.calls.map(([, to]: unknown[]) => to)).toEqual(
      [1, 2, 3].map((id) => `/teas/v${id}`),
    );
    expect(browser.close).toHaveBeenCalledTimes(3);
  });
});
