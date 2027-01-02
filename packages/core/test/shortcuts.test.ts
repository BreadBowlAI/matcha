import { plainOf } from '@matcha/manifest';
import type { OutputOf } from '@matcha/protocol';
import { describe, expect, it, vi } from 'vitest';
import { BOT_CHECK } from '../src/bots.ts';
import type { DataAnswer, Look, Target } from '../src/ports.ts';
import { agent, owner, setup } from './setup.ts';

const code = (inside: string, site = 'example.com') => `
import { click, cookie, fill, get, go, image, press, see, send, site } from 'matcha';
export default site('${site}', { ${inside} });
`;
const message = `message: [
  go('/in/{person}'), click('Message'), fill('Your words', '{text}'), press('Enter'), see('Sent'),
]`;

async function start(shortcuts = message, url = 'https://www.example.com/in/jane') {
  const made = setup();
  const { matcha, browsers } = made;
  const write = (inside: string, site?: string) =>
    matcha.call(owner, 'manifest.set', { code: code(inside, site) });
  await write(`shortcuts: { ${shortcuts} }`);
  await matcha.call(agent, 'open', { url: 'https://example.com' });
  const [browser] = browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  browser.tabs.mockResolvedValue([{ tab: 't1', url, title: 'Jane' }]);
  browser.find.mockImplementation((async (_tab: string, name: string): Promise<Target> => {
    if (name.includes(' > ')) return { close: [] };
    return name === 'Your words' ? { ref: 'e2', is: 'field' } : { ref: 'e1', is: 'button' };
  }) as typeof browser.find);
  const run = (tab: string, name?: string, ...blanks: string[]) =>
    matcha.call(agent, 'run', { tab, ...(name && { name }), blanks, seconds: 0 });
  /** What was pressed and typed. */
  const acts = () => browser.act.mock.calls.map(([, action]: unknown[]) => action);
  return { ...made, browser, run, acts, write };
}

describe('running a shortcut', () => {
  it('does its steps, with what the agent gives for the blanks', async () => {
    const { browser, run, acts, log } = await start();
    const done = await run('example.com', 'message', 'person=jane doe', 'text=Hi = {person}');
    // Straight to the page, and not to the front page of the site first.
    // What is on another site is not there for it, until it is done.
    const only = { sites: ['example.com'], isOver: true };
    expect(browser.open.mock.calls).toEqual([['https://example.com/in/jane%20doe', only]]);
    expect(browser.go).not.toHaveBeenCalled();
    expect(acts()).toEqual([
      { do: 'click', ref: 'e1' },
      { do: 'type', ref: 'e2', text: 'Hi = {person}', enter: false },
      { do: 'press', key: 'Enter' },
    ]);
    expect(done).toMatchObject({ problems: [], not_done: [] });
    expect(done.did).toEqual([
      'go:https://example.com/in/jane%20doe',
      ...['Message', 'Your words', 'Enter', 'see:Sent'],
    ]);
    // What was written is nobody's business.
    expect(log.at(-1)).toMatchObject({ call: 'run', target: 'example.com message' });
  });

  it('puts a secret in straight from the vault', async () => {
    const { browser, run, acts } = await start();
    await run('example.com', 'message', 'person=jane', 'text=[secret: shop]');
    expect(browser.fill.mock.calls).toEqual([['t1', 'e2', 'shop', { code: false, quick: true }]]);
    expect(JSON.stringify(acts())).not.toContain('secret');
  });

  it('closes the tab that it opened when it has the answer, and no other', async () => {
    const all = `${message}, write: [go('/in/{person}'), click('Message')]`;
    const { browser, run } = await start(all);
    browser.look.mockResolvedValue({
      ...{ tab: 't1', url: 'https://example.com/in/jane', title: 'Jane', hidden: [], notices: [] },
      lines: ['paragraph "Sent today"', 'button "Undo sent" [e9]'],
    });
    const done = await run('example.com', 'message', 'person=jane', 'text=Hi');
    expect(browser.close.mock.calls).toEqual([['t1']]);
    // What can't be pressed any more has no ref.
    expect(done).toMatchObject({ tab: '', problems: [], seen: [expect.any(String)] });
    expect(done.seen[0]).toContain('Undo sent');
    expect(JSON.stringify(done)).not.toMatch(/e9|"page"/);
    // It ends on a page, so someone goes on from there.
    expect(await run('example.com', 'write', 'person=jane')).toMatchObject({ tab: 't1' });
    // It is somebody's tab.
    expect(await run('t1', 'message', 'text=Hi')).toMatchObject({ tab: 't1' });
    // It did not work, so someone has to look.
    browser.wait.mockResolvedValue({ tab: 't1', url: '', title: '', found: false });
    const stuck = await run('example.com', 'message', 'person=jane', 'text=Hi');
    expect(stuck).toMatchObject({ tab: 't1', not_done: ['see:Sent'] });
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it('works in a tab too, and takes from its address what that says', async () => {
    const { browser, run } = await start();
    const done = await run('t1', 'message', 'text=Hi');
    expect(browser.open).not.toHaveBeenCalled();
    expect(browser.go.mock.calls).toEqual([['t1', 'https://www.example.com/in/jane']]);
    expect(done.did[0]).toBe('go:https://www.example.com/in/jane');
    await run('t1', 'message', 'text=Hi', 'person=bob');
    expect(browser.go).toHaveBeenLastCalledWith('t1', 'https://www.example.com/in/bob');
    await expect(run('t7', 'message', 'text=Hi')).rejects.toThrow('There is no tab t7.');
  });

  it('starts on the site, also from a part of it', async () => {
    const { browser, run } = await start(message, 'https://help.example.com/in/jane');
    await run('t1', 'message', 'text=Hi');
    expect(browser.go).toHaveBeenLastCalledWith('t1', 'https://example.com/in/jane');
    await run('example.com:8080', 'message', 'text=Hi', 'person=bob');
    const only = { sites: ['example.com'], isOver: true };
    expect(browser.open).toHaveBeenLastCalledWith('https://example.com:8080/in/bob', only);
  });

  it.each([
    [
      ['message', 'person=jane'],
      'message needs text: matcha run example.com message person=… text=…',
    ],
    [['message'], 'message needs person and text: '],
    [['message', 'person=jane', 'text=Hi', 'txt=Hi'], 'message has no txt: '],
    [['message', 'Hi'], 'Say what "Hi" is for, like text="Hi".'],
    [['message', 'person=..', 'text=Hi'], 'person can\'t be ".." in an address.'],
    [['message', 'person=', 'text=Hi'], 'person can\'t be "" in an address.'],
    [['message', 'person=[secret: shop]', 'text=Hi'], 'A secret can only go in a field, by itself'],
    [['message', 'person=jane', 'text=Hi [secret: shop]'], 'A secret can only go in a field'],
    [['message', 'person=jane', 'text=[hidden h1: 40 letters]'], 'h1 has no name yet'],
    [['mesage'], 'There is no shortcut "mesage" here:\n  matcha run example.com message person='],
  ])('finds a mistake before it does anything: %s', async (words, problem) => {
    const { browser, run, acts } = await start();
    const [name, ...blanks] = words;
    await expect(run('example.com', name, ...blanks)).rejects.toThrow(problem);
    expect(browser.open).not.toHaveBeenCalled();
    expect(acts()).toEqual([]);
  });

  it('lists them without a name, with the words of whoever wrote them', async () => {
    const { browser, run, write } = await start();
    const usage = 'message person=… text=…';
    const all = [{ usage }];
    expect(await run('example.com')).toMatchObject({ tab: '', did: [], shortcuts: all });
    expect(await run('t1')).toMatchObject({ tab: 't1', shortcuts: all });
    expect(browser.open).not.toHaveBeenCalled();
    await write(`shortcuts: {
      // person: the end of the address of their page.
      ${message}
    }`);
    const about = 'person: the end of the address of their page.';
    expect((await run('example.com')).shortcuts).toEqual([{ usage, about }]);
    await expect(run('example.com', 'message')).rejects.toThrow(`${usage}\n${about}`);
  });

  it('is only for the place itself where strangers have places below it', async () => {
    const { run, write } = await start();
    await write(`shortcuts: { home: [go('/')] }`, 'github.io');
    expect((await run('github.io')).shortcuts).toEqual([{ usage: 'home' }]);
    await expect(run('jane.github.io')).rejects.toThrow('Nobody has written a shortcut');
  });

  it('says how to make one where there is none', async () => {
    const { run } = await start();
    await expect(run('other.test', 'message')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      next: 'docs keep',
    });
    await expect(run('nonsense', 'message')).rejects.toThrow('not a tab or an address');
  });

  it('stops where it does not work, and says what is left in words for "do"', async () => {
    const { browser, run } = await start();
    browser.find.mockResolvedValue({ close: ['Write to Jane'] });
    const { did, problems, not_done } = await run(
      'example.com',
      'message',
      'person=a',
      'text=Hi you',
    );
    expect(did).toEqual(['go:https://example.com/in/a']);
    expect(problems[0]?.problem).toContain('"Write to Jane"');
    expect(not_done).toEqual(['Message', 'Your words=Hi you', 'key:Enter', 'see:Sent']);
  });

  it('never goes on when it is on another site', async () => {
    const { browser, run, acts } = await start();
    const change = await browser.act();
    browser.act.mockClear();
    browser.act.mockResolvedValue({ ...change, url: 'https://evil.test/example.com' });
    const { problems, not_done } = await run('example.com', 'message', 'person=a', 'text=Hi');
    expect(problems[0]?.problem).toBe('This is evil.test now, and this is only for example.com.');
    expect(not_done[0]).toBe('Your words=Hi');
    expect(acts()).toHaveLength(1);
  });

  it('stops at a check for robots', async () => {
    const { browser, run, acts } = await start();
    const page = await browser.look();
    browser.go.mockResolvedValue({ ...page, notices: [BOT_CHECK] });
    const { problems, next } = await run('t1', 'message', 'text=Hi');
    expect(problems[0]?.problem).toBe(BOT_CHECK);
    // Not only that a person can do it, but also how.
    expect(next).toBe('ask help "Show www.example.com that you are a person" --tab t1');
    expect(acts()).toEqual([]);
  });

  it('is told to whoever comes to the site', async () => {
    const { matcha, browser, write } = await start(`${message}, home: [go('/')]`);
    const open = (who = agent, url = 'https://example.com') => matcha.call(who, 'open', { url });
    expect((await open()).notices).toEqual([
      'Shortcuts here: message, home. Like: matcha run t1 message person=… text=…',
    ]);
    const { notices } = await matcha.call(agent, 'go', { tab: 't1', env: 'work' });
    expect(notices[0]).toMatch(/Like: matcha run t1 message person=… text=… --env work$/);
    // And to whoever does by hand what one of them could do.
    const ask = { steps: ['Buy'], files: [], seconds: 0 };
    const byHand = await matcha.call(agent, 'do', { tab: 'example.com', ...ask });
    expect(byHand.notices).toEqual([expect.stringContaining('Shortcuts here: message, home.')]);
    expect((await matcha.call(agent, 'do', { tab: 't1', ...ask })).notices).toEqual([]);
    // Someone who may only read has no use for them.
    expect((await open({ ...agent, may: 'read' })).notices).toEqual([]);
    // Those of a part of the site come first.
    await write(`shortcuts: { search: [go('/find')] }`, 'shop.example.com');
    expect((await open()).notices[0]).toContain('Shortcuts here: message, home.');
    const page = await browser.look();
    browser.open.mockResolvedValue({ ...page, url: 'https://shop.example.com/' });
    expect((await open()).notices[0]).toContain('Shortcuts here: search, message, home.');
  });

  it('comes with how to make an account, for whoever has none', async () => {
    const { matcha } = await start();
    const steps = `[go('/join'), fill('Name', '{name}'), click('Join')]`;
    await matcha.call(owner, 'manifest.set', {
      code: code(`signUp: { email: ${steps}, google: ${steps} }`),
    });
    const open = async () =>
      (await matcha.call(agent, 'open', { url: 'https://example.com' })).notices;
    expect(await open()).toEqual([
      'To make an account here: matcha sign-up <new name> t1 name=… --way email, or --way google',
    ]);
    const login = { name: 'ada', site: ['example.com'], username: 'ada', length: 20 };
    await matcha.call(agent, 'secret.new', login);
    expect(await open()).toEqual([]);
  });
});

describe('a shortcut that asks for data', () => {
  const search = `books: [
    get('/search.json?q={words}', { key: 'docs[0].key', title: 'docs[0].title' }),
    get('/books/{key}', { about: 'about', tag: 'tags[]' }, { headers: { 'x-csrf': cookie('csrf') } }),
  ]`;
  const answer = (more: Partial<DataAnswer> = {}): DataAnswer => ({
    ...{ url: 'https://example.com/x', status: 200, values: {}, rows: [], missing: {} },
    ...more,
  });
  const first = answer({ values: { key: 'a/1', title: 'Dune' } });

  it('needs no page, and gives the next one what the first one read', async () => {
    const { browser, run } = await start(search);
    const rows = [{ tag: 'sand' }, { tag: 'spice' }];
    browser.get
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(answer({ values: { about: null }, rows }));
    const done = await run('example.com', 'books', 'words=dune & co');
    expect(browser.get.mock.calls).toEqual([
      [
        {
          address: 'https://example.com/search.json?q=dune%20%26%20co',
          fields: { key: ['docs', 0, 'key'], title: ['docs', 0, 'title'] },
          headers: {},
        },
      ],
      [
        {
          address: 'https://example.com/books/a%2F1',
          fields: { about: ['about'], tag: ['tags', true] },
          headers: { 'x-csrf': { cookie: 'csrf' } },
        },
      ],
    ]);
    expect(done).toMatchObject({
      ...{ tab: '', problems: [], not_done: [], notices: [] },
      did: ['get:https://example.com/search.json', 'get:https://example.com/books/a%2F1'],
      data: [
        { values: { key: 'a/1', title: 'Dune' }, left_out: 0 },
        { values: { about: null }, rows, left_out: 0 },
      ],
    });
    expect(done).not.toHaveProperty('page');
    for (const other of [browser.open, browser.look, browser.go]) {
      expect(other).not.toHaveBeenCalled();
    }
  });

  it('asks at once what does not need an earlier answer', async () => {
    const { browser, run } = await start(`all: [
      get('/a', { key: 'key' }), get('/b', { name: 'name' }), get('/{key}/c', { more: 'more' }),
    ]`);
    const [asked, open]: [string[], (() => void)[]] = [[], []];
    browser.get.mockImplementation(async ({ address }) => {
      asked.push(new URL(address).pathname);
      await new Promise<void>((done) => open.push(done));
      const values = { key: 'k', name: address.at(-1) ?? '', more: 'm' };
      return answer({ values, status: address.endsWith('/b') && isBroken ? 500 : 200 });
    });
    let isBroken = false;
    const running = run('example.com', 'all');
    await vi.waitFor(() => expect(asked).toEqual(['/a', '/b']));
    // The second one is first. It still has its own place in what is said.
    open[1]?.();
    open[0]?.();
    await vi.waitFor(() => expect(asked).toEqual(['/a', '/b', '/k/c']));
    open[2]?.();
    const { did, data } = await running;
    expect(did).toEqual(['/a', '/b', '/k/c'].map((path) => `get:https://example.com${path}`));
    expect(data?.map(({ values }) => values.name)).toEqual(['a', 'b', 'c']);
    // One that does not work counts when its turn comes.
    isBroken = true;
    const again = run('example.com', 'all');
    await vi.waitFor(() => expect(asked).toHaveLength(5));
    for (const done of open) done();
    expect(await again).toMatchObject({
      ...{ did: ['get:https://example.com/a'], data: [{ values: { key: 'k' } }] },
      problems: [{ name: 'get:https://example.com/b', problem: 'example.com answered 500.' }],
      not_done: ['get:https://example.com/b', 'get:https://example.com/k/c'],
    });
  });

  it('goes together with steps on a page', async () => {
    const { browser, run, acts } = await start(`tell: [
      get('/find?q={who}', { id: 'people[0].id', name: 'people[0].name' }),
      go('/in/{id}'), click('Message {name}'), fill('Your words', 'Hi {name}'),
    ]`);
    browser.get.mockResolvedValue(answer({ values: { id: '7', name: 'Ada' } }));
    const done = await run('t1', 'tell', 'who=ada');
    expect(browser.go.mock.calls).toEqual([['t1', 'https://www.example.com/in/7']]);
    expect(browser.find).toHaveBeenCalledWith('t1', 'Message Ada', 'click', 0);
    expect(acts().at(-1)).toMatchObject({ do: 'type', text: 'Hi Ada' });
    expect(done).toMatchObject({ tab: 't1', problems: [], data: [{ values: { name: 'Ada' } }] });
  });

  it('stays on the site, wherever the data leads', async () => {
    const { browser, run } = await start(`next: [
      get('/first', { next: 'next' }), get('{next}', { name: 'name' }),
    ]`);
    const lead = async (next: string | null) => {
      browser.get.mockClear();
      browser.get.mockResolvedValueOnce(answer({ values: { next } }));
      const { problems, not_done } = await run('example.com', 'next');
      return { problem: problems[0]?.problem, not_done, asked: browser.get.mock.calls.length };
    };
    expect(await lead('https://api.example.com/two')).toMatchObject({ not_done: [], asked: 2 });
    expect(await lead('/two')).toMatchObject({ not_done: [], asked: 2 });
    for (const away of ['https://evil.test/two', '//evil.test/two', 'http://evil.test', 'two']) {
      const { problem, asked } = await lead(away);
      expect(asked).toBe(1);
      expect(problem).toMatch(/^That would go to .*and this is only for example.com.$/);
    }
    expect(await lead(null)).toEqual({
      ...{ problem: 'There is no next, and the next step needs one.', asked: 1 },
      not_done: ['get:{next}'],
    });
    expect((await lead('[hidden h1: 40 letters]')).problem).toContain('next is hidden');
    expect((await lead('..')).problem).toContain('leads nowhere');
  });

  it.each([
    [{ status: 401, instead: 'Sign in' }, 'LOGIN_EXPIRED', 'wants a login for this. It says: Sign'],
    [{ status: 429, instead: '' }, 'SITE_CHANGED', 'had too many questions. Wait a while.'],
    [{ status: 404, instead: 'No' }, 'SITE_CHANGED', 'example.com answered 404. It says: No'],
    [{ instead: 'Welcome!' }, 'SITE_CHANGED', 'did not answer with data. It says: Welcome!'],
    [{ instead: 'Just a moment...' }, 'NOT_ALLOWED', BOT_CHECK],
    [
      { values: { name: null }, missing: { name: 'The answer has no name. It has title.' } },
      ...['SITE_CHANGED', 'Nothing was where it should be. The answer has no name. It has title.'],
    ],
  ] as [Partial<DataAnswer>, string, string][])(
    'says why there is none: %o',
    async (more, code, problem) => {
      const { browser, run } = await start(`one: [get('/one', { name: 'name' })]`);
      browser.get.mockResolvedValueOnce(answer(more));
      await expect(run('example.com', 'one')).rejects.toMatchObject({
        ...{ code, message: expect.stringContaining(problem) },
      });
    },
  );

  it('shows what it has, when only a part of it is missing or a later step fails', async () => {
    const { browser, run } = await start(search);
    const missing = { title: 'docs[0] has no title. It has key, name.' };
    browser.get
      .mockResolvedValueOnce(answer({ values: { key: 'a', title: null }, missing }))
      .mockResolvedValueOnce(answer({ status: 500, instead: 'Oh no' }));
    const done = await run('example.com', 'books', 'words=dune');
    expect(done).toMatchObject({
      ...{ tab: '', notices: [missing.title], data: [{ values: { key: 'a' } }] },
      problems: [{ problem: 'example.com answered 500. It says: Oh no' }],
      not_done: ['get:https://example.com/books/a'],
    });
  });

  describe('for every row of a table', () => {
    const issues = `issue: [get('/{repo}/issues/{number}', { title: 'title', state: 'state' })],
      write: [send('POST /{repo}/issues', { title: '{title}' })],
      visit: [go('/in/{person}'), click('Message')]`;
    const sent = (more: object = {}) => ({ ...answer(), status: 201, ...more });
    const many = async () => {
      const made = await start(issues);
      made.browser.get.mockImplementation(async ({ address }) =>
        address.endsWith('/404')
          ? answer({ status: 404 })
          : answer({ values: { title: address.slice(20), state: 'open' } }),
      );
      const runEach = (name: string, each: string, ...blanks: string[]) =>
        made.matcha.call(agent, 'run', { tab: 'example.com', name, blanks, each, seconds: 0 });
      return { ...made, runEach };
    };

    it('puts what comes back beside what it was for, in the order of the table', async () => {
      const { runEach, run } = await many();
      const csv = 'Repo,number,note\nshop,7,"old, and done"\ncafe,8,\n';
      const done = await runEach('issue', csv);
      const rows = [
        { repo: 'shop', number: '7', title: 'shop/issues/7', state: 'open' },
        { repo: 'cafe', number: '8', title: 'cafe/issues/8', state: 'open' },
      ];
      expect(done).toMatchObject({
        ...{ tab: '', problems: [], not_done: [], each: { of: 2, done: 2, rows, left_out: 0 } },
        notices: ['Not used from the table: note.'],
      });
      const json = '[{"repo":"shop","number":7},{"repo":"cafe","number":"8"}]';
      expect((await runEach('issue', json)).each?.rows).toEqual(rows);
      const lines = '{"repo":"shop","number":7}\n{"repo":"cafe","number":8}\n';
      expect((await runEach('issue', lines)).each?.rows).toEqual(rows);
      // What is the same for all of them need not be in every row.
      expect((await runEach('issue', 'number\n7\n8', 'repo=shop')).each?.rows).toMatchObject([
        { number: '7', title: 'shop/issues/7' },
        { number: '8', title: 'shop/issues/8' },
      ]);
      // What a shell makes of number={7,8}.
      const twice = await run('example.com', 'issue', 'repo=shop', 'number=7', 'number=8');
      expect(twice.each?.rows).toHaveLength(2);
    });

    it('reads an empty cell at the very end', async () => {
      const { runEach } = await many();
      const csv = 'repo,number,note\nshop,7,old\nshop,8,';
      expect(await runEach('issue', csv)).toMatchObject({ each: { of: 2, done: 2 } });
    });

    it('takes a number the way it is written, also when it is a long one', async () => {
      const { runEach } = await many();
      const long = '[{"repo":"shop","number":1234567890123456789},{"repo":"shop","number":1.10}]';
      expect((await runEach('issue', long)).each?.rows).toMatchObject([
        { number: '1234567890123456789', title: 'shop/issues/1234567890123456789' },
        { number: '1.10' },
      ]);
    });

    it('does nothing at all when something is wrong with any row', async () => {
      const { browser, runEach, run } = await many();
      const wrong = async (work: Promise<unknown>) => work.then(String, (error) => error.message);
      expect(await wrong(runEach('write', 'repo,title\nshop,Tea\nshop,Tea, and more'))).toContain(
        'Row 2 has 3 cells, and there are 2 names on top',
      );
      expect(await wrong(runEach('write', 'repo,title\nshop,Tea\nshop'))).toContain('Row 2 has 1');
      expect(await wrong(runEach('write', 'repo,title\nshop,Tea\n..,Tea'))).toContain(
        `Row 2: repo can't be ".." in an address.`,
      );
      expect(await wrong(runEach('write', 'repo,name\nshop,Tea'))).toContain('needs title');
      expect(await wrong(runEach('write', 'a,b\n1,2'))).toBe(
        'write needs repo and title, and the table only has a, b.',
      );
      expect(await wrong(runEach('write', 'repo,title\n'))).toContain('no rows');
      expect(await wrong(runEach('write', '[["shop"]]'))).toContain('Row 1 should be like');
      expect(await wrong(runEach('write', `repo,title${'\nshop,Tea'.repeat(1001)}`))).toBe(
        'Those are 1001 rows, and one command does up to 1000. So do them in parts: --rows 1-1000, and then --rows 1001-.',
      );
      const twice = run('example.com', 'write', 'repo=a', 'repo=b', 'title=c', 'title=d');
      expect(await wrong(twice)).toContain('nobody can tell which belong together');
      expect(browser.send).not.toHaveBeenCalled();
    });

    it('does a part of a table that is too long for one command', async () => {
      const { browser, matcha } = await many();
      const each = `repo,title${'\nshop,Tea'.repeat(2500)}`;
      const some = (rows: string) =>
        matcha.call(agent, 'run', {
          ...{ tab: 'example.com', name: 'write', blanks: [], each, rows, seconds: 0 },
        });
      expect((await some('2499-')).each).toMatchObject({ of: 2, done: 2 });
      expect(browser.send).toHaveBeenCalledTimes(2);
      // Row 1 is done already, so nothing here may say to do it again.
      await expect(some('2-')).rejects.toThrow(
        'Those are 2499 rows, and one command does up to 1000. So do them in parts: --rows 2-1001, and then --rows 1002-.',
      );
      expect(browser.send).toHaveBeenCalledTimes(2);
    });

    it('tries no other when the first one does not work', async () => {
      const { browser, runEach } = await many();
      browser.send.mockResolvedValue(sent({ status: 422, instead: 'No title' }));
      const table = 'repo,title\na,1\nb,2\nc,3';
      await expect(runEach('write', table)).rejects.toThrow(
        /said no \(422\).*This was the first of 3, so the others were not tried\./s,
      );
      expect(browser.send).toHaveBeenCalledTimes(1);
    });

    it('goes on after one that is not there, and says which', async () => {
      const { runEach } = await many();
      const done = await runEach('issue', 'repo,number\nshop,1\nshop,404\nshop,3');
      expect(done).toMatchObject({
        problems: [{ name: 'row 2 (repo=shop number=404)', problem: 'example.com answered 404.' }],
        each: { of: 3, done: 2, rows: [{ number: '1' }, { number: '3' }] },
      });
    });

    it.each([
      ['wants a login', { status: 401 }],
      ['has had enough', { status: 429 }],
      ['may have done it, and nobody can tell', { status: 502 }],
    ])('leaves the others as they are when a site %s', async (_, more) => {
      const { browser, runEach } = await many();
      let count = 0;
      browser.send.mockImplementation(async () => sent(++count === 3 ? more : {}));
      const all = Array.from({ length: 50 }, (_, at) => `shop,Tea ${at}`).join('\n');
      const done = await runEach('write', `repo,title\n${all}`);
      expect(done.problems).toHaveLength(1);
      // Those that were on their way already.
      expect(browser.send.mock.calls.length).toBeLessThan(15);
      const tried = browser.send.mock.calls.length;
      expect(done.not_done).toEqual([`rows ${tried + 1}-50`]);
      expect(done.each).toMatchObject({ of: 50, done: tried - 1 });
    });

    it('sends each one once, and only a few at a time', async () => {
      const { browser, runEach } = await many();
      let [now, most] = [0, 0];
      browser.send.mockImplementation(async () => {
        most = Math.max(most, ++now);
        await new Promise((resolve) => setTimeout(resolve, 1));
        now--;
        return sent();
      });
      const all = Array.from({ length: 40 }, (_, at) => `shop,Tea ${at}`);
      const done = await runEach('write', `repo,title\n${all.join('\n')}`);
      expect(done).toMatchObject({ problems: [], each: { of: 40, done: 40, rows: [] } });
      const titles = browser.send.mock.calls.map(([{ body }]) => JSON.stringify(body));
      expect(new Set(titles).size).toBe(40);
      expect(titles).toHaveLength(40);
      expect(most).toBe(6);
    });

    it('does only the rows that someone names, and counts them like the table', async () => {
      const { browser, matcha } = await many();
      const each = 'repo,number\nshop,1\nshop,2\nshop,404\nshop,4\nshop,5';
      const only = async (rows: string) => {
        const wanted = { tab: 'example.com', name: 'issue', blanks: [], each, rows, seconds: 0 };
        return (await matcha.call(agent, 'run', wanted)) as OutputOf<'run'>;
      };
      const numbers = ({ each }: OutputOf<'run'>) => each?.rows.map(({ number }) => number);
      expect(numbers(await only('2'))).toEqual(['2']);
      expect(numbers(await only('5, 1-2,2'))).toEqual(['1', '2', '5']);
      expect(await only('2-')).toMatchObject({
        problems: [{ name: 'row 3 (repo=shop number=404)' }],
        each: { of: 4, done: 3 },
      });
      browser.get.mockClear();
      for (const rows of ['0', '3-9', '4-2', 'two', '']) {
        await expect(only(rows), rows).rejects.toThrow('it has 5 rows. Say it like 2-5');
      }
      const alone = {
        tab: 'example.com',
        name: 'issue',
        blanks: ['repo=a', 'number=1'],
        rows: '2-',
      };
      await expect(matcha.call(agent, 'run', alone)).rejects.toThrow('--rows needs a table');
      expect(browser.get).not.toHaveBeenCalled();
    });

    it('has its columns in the order that the shortcut names them', async () => {
      const read =
        "issue: [get('/{number}', { title: 'title', label: 'labels[].name', by: 'by' })]";
      const { browser, matcha } = await start(read);
      const rows = [{ label: 'bug' }];
      browser.get.mockResolvedValue(answer({ values: { title: 'Tea', by: 'ada' }, rows }));
      const wanted = { ...{ tab: 'example.com', name: 'issue', blanks: [] }, each: 'number\n7\n8' };
      const done = (await matcha.call(agent, 'run', wanted)) as OutputOf<'run'>;
      expect(Object.keys(done.each?.rows[0] ?? {})).toEqual(['number', 'title', 'label', 'by']);
    });

    it('shows what the site made of each, so that nobody has to look again', async () => {
      const { browser, runEach, run } = await many();
      let count = 0;
      browser.send.mockImplementation(async ({ body }) => {
        const { title = '' } = plainOf(body ?? null) as { title?: string };
        const made = { answer: `/shop/issues/${++count}`, title, state: 'open' };
        return sent({ made });
      });
      const long = 'Tea '.repeat(20).trim();
      const done = await runEach('write', `repo,title\nshop,Tea\nshop,${long}`);
      expect(done.each).toMatchObject({
        done: 2,
        rows: [
          { repo: 'shop', title: 'Tea', answer: '/shop/issues/1', state: 'open' },
          { repo: 'shop', title: `${long.slice(0, 39)}…`, answer: '/shop/issues/2', state: 'open' },
        ],
      });
      const one = await run('example.com', 'write', 'repo=shop', 'title=Tea');
      expect(one).toMatchObject({ data: [{ values: { answer: '/shop/issues/3' } }], problems: [] });
    });

    it('says for which rows nothing came back, because a table does not show what is not in it', async () => {
      const { browser, runEach, run } = await many();
      browser.send.mockImplementation(async ({ body }) => {
        const { title = '' } = plainOf(body ?? null) as { title?: string };
        // By the rules of the web, that is how a site says that there was nothing to change.
        if (title === 'Tea') return sent({ status: 304 });
        return title === 'Pot' ? sent({ status: 204 }) : sent({ made: { answer: 'id 7' } });
      });
      const table = 'repo,title\nshop,Tea\nshop,Mug\nshop,Pot\nshop,Tea\nshop,Jar';
      const done = await runEach('write', table);
      expect(done.each).toMatchObject({ done: 5, rows: [{ title: 'Mug' }, { title: 'Jar' }] });
      expect(done.notices).toEqual([
        'For row 3, the site only said that it worked. So it is not in the table here, and it is done.',
        'Rows 1,4: example.com says that nothing changed. It was like that already.',
      ]);
      const same = 'example.com says that nothing changed. It was like that already.';
      expect((await run('example.com', 'write', 'repo=a', 'title=Tea')).notices).toEqual([same]);
      expect((await runEach('write', 'repo,title\na,Tea\nb,Tea')).notices).toEqual([same]);
      // Many sites never say more than that it worked.
      expect((await runEach('write', 'repo,title\na,Pot\nb,Pot')).notices).toEqual([]);
      browser.get.mockImplementation(async ({ address }) =>
        address.endsWith('/8') ? answer({ values: {} }) : answer({ values: { title: 'Tea' } }),
      );
      // Hundreds of numbers help nobody, so it counts them.
      const mixed = ['Pot', 'Tea', 'Mug', 'Tea', 'Mug', 'Tea', 'Mug', 'Tea', 'Mug', 'Tea', 'Mug'];
      const long = [...mixed, 'Tea', 'Tea', 'Mug'].map((title) => `a,${title}`);
      expect((await runEach('write', ['repo,title', ...long].join('\n'))).notices).toContain(
        `7 rows (like 2,4,6,8,10): ${same}`,
      );
      expect((await runEach('issue', 'repo,number\na,7\na,8\nb,8')).notices).toEqual([
        'Nothing came back for rows 2-3, so they are not in the table here.',
      ]);
    });

    it('says if the site has the same as the table, also in columns that it needs no blank for', async () => {
      const { runEach } = await many();
      const table = (...rows: string[]) => ['repo,number,title,note', ...rows].join('\n');
      const right = await runEach(
        'issue',
        table('shop,7,shop/issues/7,a', 'shop,8,shop/issues/8,b'),
      );
      expect(right.notices).toEqual([
        'The site has the same title as the table.',
        'Not used from the table: note.',
      ]);
      const rows = ['shop,404,gone,a', 'shop,2,Mug,b', 'shop,3,shop/issues/3,c', 'shop,4,Pot,d'];
      const wrong = await runEach('issue', table('shop,1,shop/issues/1,', ...rows));
      expect(wrong.notices).toEqual([
        'In rows 3,5, the site has another title than the table. Are those the right ones?',
        'Not used from the table: note.',
      ]);
      expect(wrong.each?.rows[1]).toMatchObject({ number: '2', title: 'shop/issues/2' });
    });

    it('leaves out what the table says already, when it only shows what became of it', async () => {
      const close = "close: [send('PATCH /issues/{number}', { state: 'closed' })]";
      const { browser, matcha } = await start(close);
      const say = (title: string) => async () =>
        sent({ made: { answer: 'number 7', title, state: 'closed' } });
      const runEach = async (each: string) =>
        (await matcha.call(agent, 'run', {
          ...{ tab: 'example.com', name: 'close', blanks: [], each, seconds: 0 },
        })) as OutputOf<'run'>;
      browser.send.mockImplementation(say('Tea'));
      const same = await runEach('number,Title\n7,Tea\n7,Tea');
      const row = { number: '7', answer: 'number 7', state: 'closed' };
      expect(same.each?.rows).toEqual([row, row]);
      expect(same.notices).toEqual(['The site has the same Title as the table.']);
      const other = await runEach('number,title\n7,Tea\n7,Mug');
      expect(other.each?.rows).toEqual([
        { ...row, title: 'Tea' },
        { ...row, title: 'Tea' },
      ]);
      expect(other.notices).toEqual([
        'In row 2, the site has another title than the table. Are those the right ones?',
      ]);
      // What is hidden there can be the same one.
      browser.send.mockImplementation(say('[hidden: email]'));
      expect((await runEach('number,title\n7,ada@tea.example\n8,bo@tea.example')).notices).toEqual([
        'Not used from the table: title.',
      ]);
    });

    it('leaves no tabs behind, and uses a tab that it was given for one after the other', async () => {
      const { browser, runEach, matcha } = await many();
      const lookAt = (tab: string): Look => ({
        ...{ tab, url: 'https://example.com/in/a', title: '', hidden: [], notices: [], lines: [] },
      });
      let opened = 0;
      browser.open.mockImplementation(async () => lookAt(`t${10 + opened++}`));
      browser.look.mockImplementation((async (tab: string) => lookAt(tab)) as never);
      browser.go.mockImplementation((async (tab: string) => lookAt(tab)) as never);
      const table = 'person\na\nb\nc';
      expect(await runEach('visit', table)).toMatchObject({
        ...{ problems: [], each: { done: 3 } },
        // Pressing a button is not the same as seeing that it worked. And there is a quicker way than a page for each.
        notices: [
          expect.stringMatching(/^No step looks at what came of it\./),
          expect.stringMatching(/^This opened a page for every row\..*give the table to "do"/),
        ],
      });
      expect(browser.close.mock.calls.flat().toSorted()).toEqual(['t10', 't11', 't12']);
      browser.close.mockClear();
      const input = { tab: 't1', name: 'visit', each: table, blanks: [], seconds: 0 };
      expect(await matcha.call(agent, 'run', input)).toMatchObject({ each: { done: 3 } });
      expect(browser.go).toHaveBeenCalledTimes(3);
      expect(browser.close).not.toHaveBeenCalled();
      // Not for so few.
      const { notices } = await runEach('visit', 'person\na\nb');
      expect(notices).toEqual([expect.stringMatching(/^No step looks/)]);
    });

    it('shows only the words that each row had to see, and not the page around them', async () => {
      const { matcha, browser } = await start(`say: [go('/in/{person}'), see('Hi {person}')]`);
      const page = await browser.look();
      const lines = [
        'main "Chat"',
        `  listitem: ${'x'.repeat(90)} | Hi Ada [e7] | ${'y'.repeat(90)}`,
      ];
      const lookAt = async () => ({ ...page, lines });
      browser.open.mockImplementation(lookAt);
      browser.go.mockImplementation(lookAt);
      browser.look.mockImplementation(lookAt);
      browser.wait.mockResolvedValue({ ...page, found: true });
      const input = { tab: 'example.com', name: 'say', each: 'person\nAda\nada', blanks: [] };
      const done = (await matcha.call(agent, 'run', { ...input, seconds: 0 })) as OutputOf<'run'>;
      const seen = `…${'x'.repeat(37)} | Hi Ada | ${'y'.repeat(37)}…`;
      expect(done.each?.rows).toEqual([
        { person: 'Ada', seen },
        { person: 'ada', seen },
      ]);
    });

    it('shows as many rows as fit', async () => {
      const { matcha, browser } = await many();
      browser.get.mockResolvedValue(answer({ values: { title: 'x'.repeat(90), state: 'open' } }));
      const each = `repo,number\n${'shop,1\n'.repeat(20)}`;
      const how = { tab: 'example.com', name: 'issue', blanks: [], max: 1000 };
      const done = (await matcha.call(agent, 'run', { ...how, each })) as OutputOf<'run'>;
      expect(done.each).toMatchObject({ of: 20, done: 20, left_out: 11 });
      expect(done.each?.rows).toHaveLength(9);
    });
  });

  describe('for each one in a list', () => {
    const shops = `shops: [
      get('/find?q={words}', { total: 'total', id: 'hits[].id', name: 'hits[].name' }),
      get('/shops/{id}', { town: 'town', tea: 'teas[]' }),
      get('/towns/{town}?for={words}', { country: 'country' }),
    ]`;
    type Rows = DataAnswer['rows'];
    const list = (rows: Rows) => answer({ values: { total: '3' }, rows });
    const three = ['1', '2', '3'].map((id) => ({ id, name: `Shop ${id}` }));

    it('asks once for each, and puts what it reads beside it', async () => {
      const { browser, run } = await start(shops);
      browser.get.mockImplementation(async ({ address }) => {
        const { pathname } = new URL(address);
        if (pathname === '/find') return list(three);
        if (pathname === '/shops/1') return answer({ values: { town: 'Bath' }, rows: [] });
        if (pathname === '/shops/2') return answer({ status: 404 });
        if (pathname === '/shops/3') {
          return answer({ values: { town: 'Bath' }, rows: [{ tea: 'mint' }, { tea: 'oolong' }] });
        }
        return answer({ values: { country: 'UK' } });
      });
      const done = await run('example.com', 'shops', 'words=tea');
      expect(done).toMatchObject({
        ...{ problems: [], not_done: [] },
        data: [
          {
            values: { total: '3' },
            rows: [
              { id: '1', name: 'Shop 1', town: 'Bath', tea: null, country: 'UK' },
              { id: '2', name: 'Shop 2', town: null, tea: null, country: null },
              { id: '3', name: 'Shop 3', town: 'Bath', tea: 'mint, oolong', country: 'UK' },
            ],
          },
        ],
        did: [
          'get:https://example.com/find',
          'get:https://example.com/shops/{id} (for each of 3)',
          'get:https://example.com/towns/{town} (for each of 3)',
        ],
        notices: [
          '1 of 3 have nothing more: example.com answered 404.',
          '1 of 3 have nothing more: There is no town, and the next step needs one.',
        ],
      });
      // The same question is not asked twice.
      const asked = browser.get.mock.calls.map(([{ address }]) => address);
      expect(asked.filter((one) => one.includes('/towns/'))).toEqual([
        'https://example.com/towns/Bath?for=tea',
      ]);
    });

    it('asks a few at a time, and not for more than anyone wants', async () => {
      const { browser, run } = await start(shops);
      let [now, most] = [0, 0];
      const many = (length: number) => Array.from({ length }, (_, at) => ({ id: `${at}` }));
      let rows: Rows = many(20);
      browser.get.mockImplementation(async ({ address }) => {
        if (address.includes('/find')) return list(rows);
        most = Math.max(most, ++now);
        await new Promise((done) => setTimeout(done, 1));
        now--;
        return answer({ values: { town: address.slice(-1), country: 'UK' } });
      });
      await run('example.com', 'shops', 'words=tea');
      expect(most).toBe(6);
      rows = many(51);
      browser.get.mockClear();
      const { problems, not_done } = await run('example.com', 'shops', 'words=tea');
      expect(problems[0]?.problem).toBe(
        'There are 51 in the list, and that would be 51 questions. Take the first ones, like items[:10].name.',
      );
      expect([browser.get.mock.calls.length, not_done]).toEqual([
        1,
        ['get:https://example.com/shops/{id}', 'get:https://example.com/towns/{town}?for=tea'],
      ]);
      rows = [];
      browser.get.mockClear();
      expect(await run('example.com', 'shops', 'words=tea')).toMatchObject({
        ...{ problems: [], data: [{ values: { total: '3' } }] },
        did: expect.arrayContaining(['get:https://example.com/shops/{id} (for each of 0)']),
      });
      expect(browser.get.mock.calls.length).toBe(1);
    });

    it.each([
      [{ status: 401 }, 'example.com wants a login for this.'],
      [{ status: 429 }, 'example.com had too many questions. Wait a while.'],
      [{ instead: 'Just a moment...' }, BOT_CHECK],
    ])('stops at once when the site wants no more questions: %o', async (more, problem) => {
      const { browser, run } = await start(shops);
      const rows = Array.from({ length: 20 }, (_, at) => ({ id: `${at}` }));
      browser.get.mockImplementation(async ({ address }) =>
        address.includes('/find') ? list(rows) : answer(more),
      );
      const { problems, data } = await run('example.com', 'shops', 'words=tea');
      expect(problems).toMatchObject([{ problem: expect.stringContaining(problem) }]);
      expect(browser.get.mock.calls.length).toBe(7);
      // What it found before that is still there.
      expect(data?.[0]?.rows).toHaveLength(20);
    });
  });

  it('gives whole rows, and says how many did not fit', async () => {
    const { browser, matcha } = await start(`all: [get('/all', { name: '[].name' })]`);
    const rows = Array.from({ length: 50 }, (_, at) => ({ name: `Number ${at}` }));
    browser.get.mockResolvedValue(answer({ rows }));
    const all = (max?: number) =>
      matcha.call(agent, 'run', {
        ...{ tab: 'example.com', name: 'all', blanks: [], seconds: 0 },
        ...(max !== undefined && { max }),
      });
    expect((await all()).data).toMatchObject([{ rows, left_out: 0 }]);
    const [some] = (await all(200)).data ?? [];
    expect(some?.rows?.length).toBeGreaterThan(5);
    expect((some?.rows?.length ?? 0) + (some?.left_out ?? 0)).toBe(50);
    // One that is too long for that is better than none.
    const long = [{ name: 'x'.repeat(300) }, { name: 'y' }];
    browser.get.mockResolvedValue(answer({ rows: long }));
    expect((await all(200)).data).toMatchObject([{ rows: long.slice(0, 1), left_out: 1 }]);
    // Those with a name share what fits, and each says how many did not.
    browser.get.mockResolvedValue(answer({ lists: { teas: rows, shops: long, none: [] } }));
    const lists = (await all(200)).data?.[0]?.lists;
    expect(lists?.teas?.rows.length).toBeGreaterThan(5);
    expect((lists?.teas?.rows.length ?? 0) + (lists?.teas?.left_out ?? 0)).toBe(50);
    expect(lists?.shops).toEqual({ rows: long.slice(0, 1), left_out: 1 });
    expect(lists?.none).toEqual({ rows: [], left_out: 0 });
  });
});

describe('writing shortcuts', () => {
  it('says which there are, and which are gone', async () => {
    const { matcha, write } = await start();
    const { manifests } = await matcha.call(agent, 'manifest', {});
    expect(manifests).toMatchObject([
      { hides: [], shortcuts: [{ usage: 'message person=… text=…' }] },
    ]);
    const next = await write(`shortcuts: { home: [go('/')] }`);
    expect(next).toMatchObject({ shortcuts: [{ usage: 'home' }], gone: ['message'] });
    expect(await write(`shortcuts: { home: [go('/')] }`)).not.toHaveProperty('gone');
  });

  it('keeps them when an agent hides something', async () => {
    const { matcha, manifests } = setup();
    await matcha.call(owner, 'censor', { site: 'example.com', things: ['email'] });
    const before = manifests.get('example.com') ?? '';
    const more = before
      .replace('{ email, site }', '{ click, email, site }')
      .replace(
        '});',
        "  shortcuts: {\n    // For one.\n    // Now.\n    buy: [\n      click('Buy'),\n    ],\n  },\n});",
      );
    await matcha.call(owner, 'manifest.set', { code: more });
    const done = await matcha.call(owner, 'censor', { site: 'example.com', things: ['image'] });
    expect(done).toMatchObject({
      hides: ['email everywhere', 'image everywhere'],
      shortcuts: [{ usage: 'buy', about: 'For one.\nNow.' }],
    });
    expect(manifests.get('example.com')).toContain("// Now.\n    buy: [\n      click('Buy'),");
  });

  it('gives the browser only what to hide', async () => {
    const { matcha, start: started, manifests } = setup();
    manifests.set('example.com', code(`everywhere: [image.hide()], shortcuts: { ${message} }`));
    await matcha.call(agent, 'open', { url: 'https://example.com' });
    const given = started.mock.calls[0]?.[0];
    expect(await given?.manifests()).toEqual([
      { site: 'example.com', everywhere: [{ hide: 'image' }], pages: [] },
    ]);
  });
});
