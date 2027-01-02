import { describe, expect, it } from 'vitest';
import { BOT_CHECK } from '../src/bots.ts';
import type { DataAnswer, SendAnswer, Target } from '../src/ports.ts';
import { agent, owner, setup } from './setup.ts';

const POST = 'send:POST https://example.com/api/notes';
const add = `add: [
  send('POST /api/notes', { list: number('{list}'), text: '{text}' }, { headers: { 'x-csrf': cookie('csrf') } }),
  get('/api/notes?last=1', { said: 'notes[0].text' }),
]`;

async function start(shortcuts: string) {
  const { matcha, browsers } = setup();
  await matcha.call(owner, 'manifest.set', {
    code: `import { click, cookie, fill, form, get, go, number, see, send, site } from 'matcha';
      export default site('example.com', { shortcuts: { ${shortcuts} } });`,
  });
  await matcha.call(agent, 'open', { url: 'https://example.com' });
  const [browser] = browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  browser.tabs.mockResolvedValue([{ tab: 't1', url: 'https://www.example.com/', title: 'Notes' }]);
  browser.find.mockImplementation((async (_tab: string, name: string): Promise<Target> => {
    if (name.includes(' > ')) return { close: [] };
    return name === 'Your words' ? { ref: 'e2', is: 'field' } : { ref: 'e1', is: 'button' };
  }) as typeof browser.find);
  const run = (where: string, name: string, ...blanks: string[]) =>
    matcha.call(agent, 'run', { tab: where, name, blanks, seconds: 0 });
  const sends = (more: Partial<SendAnswer> = {}) =>
    browser.send.mockResolvedValueOnce({ ...answer({ status: 201 }), ...more });
  const gets = (more: Partial<DataAnswer> = {}) => browser.get.mockResolvedValueOnce(answer(more));
  return { browser, run, sends, gets };
}

const answer = (more: Partial<DataAnswer> = {}): DataAnswer => ({
  ...{ url: 'https://example.com/x', status: 200, values: {}, rows: [], missing: {} },
  ...more,
});

describe('a shortcut that sends something', () => {
  it('sends it once, in its turn, and then looks', async () => {
    const { browser, run } = await start(add);
    const turns: string[] = [];
    browser.send.mockImplementationOnce(async () => {
      turns.push('sends');
      await new Promise((resolve) => setTimeout(resolve, 5));
      turns.push('has sent');
      return answer({ status: 201 });
    });
    browser.get.mockImplementationOnce(async () => {
      turns.push('asks');
      return answer({ values: { said: 'Hi "you" {list}' } });
    });
    const done = await run('example.com', 'add', 'list=12', 'text=Hi "you" {list}');
    expect(turns).toEqual(['sends', 'has sent', 'asks']);
    expect(browser.send.mock.calls.map(([wanted]) => wanted)).toEqual([
      {
        ...{ method: 'POST', address: 'https://example.com/api/notes', fields: {} },
        body: { all: { list: { number: '12' }, text: 'Hi "you" {list}' } },
        headers: { 'x-csrf': { cookie: 'csrf' } },
      },
    ]);
    expect(done).toMatchObject({
      ...{ tab: '', problems: [], not_done: [], notices: [], url: 'https://example.com/x' },
      did: [`${POST} (201)`, 'get:https://example.com/api/notes'],
      data: [{ values: { said: 'Hi "you" {list}' } }],
    });
    expect(browser.open).not.toHaveBeenCalled();
    // One that only sends has no data to show, and says that it is done.
    const quiet = await start(`drop: [send('DELETE /api/notes/{id}')]`);
    quiet.sends({ status: 204 });
    const dropped = await quiet.run('example.com', 'drop', 'id=a/7');
    expect(dropped).toMatchObject({ problems: [], did: [expect.stringContaining('a%2F7 (204)')] });
    expect(dropped).not.toHaveProperty('data');
  });

  it('sends nothing when a value can not be right', async () => {
    const { browser, run } = await start(add);
    for (const list of ['twelve', '', '007', '1,200', '[1]', '1}']) {
      await expect(run('example.com', 'add', `list=${list}`, 'text=a')).rejects.toMatchObject({
        ...{ code: 'BAD_INPUT', message: expect.stringContaining('list has to be a number') },
      });
    }
    await expect(run('example.com', 'add', 'list=1', 'text=[secret: mail]')).rejects.toMatchObject({
      ...{ code: 'BAD_INPUT', message: expect.stringContaining('only go in a field') },
    });
    await expect(run('example.com', 'add', 'list=1')).rejects.toThrow('add needs text');
    expect(browser.send).not.toHaveBeenCalled();
    // Only what goes in an address can't be dots, or nothing.
    for (const text of ['...', '']) {
      expect((await run('example.com', 'add', 'list=-1.5e3', `text=${text}`)).did).toHaveLength(2);
    }
  });

  it('gives what it reads to the next step, when that can use it', async () => {
    const { browser, run, sends, gets } = await start(`twice: [
      get('/me', { list: 'list', word: 'word' }),
      send('POST /api/notes', { list: number('{list}'), text: '{word}' }, { read: { id: 'id' } }),
      send('PATCH /api/notes/{id}', { done: true }),
    ]`);
    gets({ values: { list: '4', word: '..' } });
    sends({ values: { id: 'n1' } });
    sends();
    const done = await run('example.com', 'twice');
    expect(done).toMatchObject({
      problems: [],
      not_done: [],
      data: [{}, { values: { id: 'n1' } }],
    });
    const [, [second]] = browser.send.mock.calls as [unknown, [unknown]];
    expect(second).toMatchObject({ address: 'https://example.com/api/notes/n1', method: 'PATCH' });

    const stops = async (values: DataAnswer['values']) => {
      browser.send.mockClear();
      gets({ values });
      const { problems } = await run('example.com', 'twice');
      expect(browser.send).not.toHaveBeenCalled();
      return problems[0]?.problem;
    };
    expect(await stops({ list: 'four', word: 'a' })).toBe(
      'list is "four", and the next step needs a number.',
    );
    expect(await stops({ list: '4', word: null })).toContain('There is no word');
    expect(await stops({ list: '4', word: '[hidden h1: 40 letters]' })).toContain('is hidden');
  });

  it('is not sent when a step before it did not work', async () => {
    const { browser, run } = await start(`tell: [click('Gone'), send('POST /api/notes', {})]`);
    browser.find.mockResolvedValue({ close: [] });
    const { problems, not_done } = await run('t1', 'tell');
    expect(problems).toMatchObject([{ name: 'Gone' }]);
    expect(not_done).toEqual(['Gone', 'send:POST https://www.example.com/api/notes']);
    expect(browser.send).not.toHaveBeenCalled();
  });

  it.each([
    [
      { status: 422, instead: '{"text":"Too long"}' },
      'said no (422). It says: {"text":"Too long"}',
    ],
    [{ status: 403, instead: '' }, 'example.com said no (403).'],
    [{ status: 200, refused: 'Sold out' }, 'example.com says that it did not work: Sold out'],
    [{ status: 401, instead: 'Hm' }, 'example.com wants a login for this. It says: Hm'],
    [{ status: 429, instead: '' }, 'had too many questions. Wait a while.'],
    [{ status: 403, instead: 'Just a moment...' }, BOT_CHECK],
  ])('says no when the site does: %o', async (more, problem) => {
    const { browser, run, sends } = await start(add);
    sends(more);
    await expect(run('example.com', 'add', 'list=1', 'text=a')).rejects.toThrow(problem);
    expect(browser.get).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 0, unsure: 'example.com did not answer.' }, 'example.com did not answer. It may'],
    [
      { status: 502, instead: 'Bad' },
      'answered 502, so something went wrong there. It says: Bad. It may',
    ],
  ])('never says that it did not work when nobody can tell: %o', async (more, problem) => {
    const { browser, run, sends, gets } = await start(add);
    sends(more);
    gets({ values: { said: 'Milk' } });
    const done = await run('example.com', 'add', 'list=1', 'text=a');
    expect(done.problems).toEqual([{ name: POST, problem: expect.stringContaining(problem) }]);
    // To read is harmless, and it is what shows if it worked. Nobody but the agent decides that.
    expect(done.problems[0]?.problem).toMatch(
      /It may have worked.* The steps after it read what is there now\. Check that before you send it again\.$/,
    );
    expect(done).toMatchObject({
      ...{ did: ['get:https://example.com/api/notes'], not_done: [] },
      data: [{ values: { said: 'Milk' } }],
    });
    expect(browser.send).toHaveBeenCalledTimes(1);
  });

  it('does only what is harmless after something that may have worked', async () => {
    const { browser, run, sends, gets } = await start(`
      again: [
        send('POST /a', { a: 1 }, { read: { id: 'id' } }),
        get('/all', { n: 'n' }), get('/a/{id}', { b: 'b' }), get('/c', { c: 'c' }),
      ],
      two: [send('POST /a'), get('/all', { n: 'n' }), send('POST /b'), get('/b', { b: 'b' })],
      page: [send('POST /a'), go('/all'), see('a')],
      lost: [send('POST /a'), get('/all', { n: 'n' })],
    `);
    const unsure = { status: 0, unsure: 'example.com did not answer.' };
    const doing = async (name: string) => {
      browser.send.mockClear();
      sends(unsure);
      const { did, not_done, problems } = await run('example.com', name);
      expect(browser.send).toHaveBeenCalledTimes(1);
      const said = problems.map(({ problem }) => problem).join(' ');
      return { did, not_done, looked: said.endsWith('Check that before you send it again.') };
    };
    const at = (path: string) => `https://example.com${path}`;
    gets({ values: { n: '1' } });
    // It needs the answer that never came.
    expect(await doing('again')).toEqual({
      ...{ did: [`get:${at('/all')}`], looked: true },
      not_done: [`get:${at('/a/{id}')}`, `get:${at('/c')}`],
    });
    gets({ values: { n: '1' } });
    expect(await doing('two')).toEqual({
      ...{ did: [`get:${at('/all')}`], looked: true },
      not_done: [`send:POST ${at('/b')}`, `get:${at('/b')}`],
    });
    expect(await doing('page')).toEqual({
      ...{ did: [], looked: false, not_done: [`go:${at('/all')}`, 'see:a'] },
    });
    gets({ status: 500, instead: 'Oh no' });
    expect(await doing('lost')).toEqual({
      ...{ did: [], looked: false, not_done: [`get:${at('/all')}`] },
    });
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('can find the one that is meant by its name', async () => {
    const { browser, run, gets } = await start(`like: [
      get('/dishes', { id: 'dishes[name={dish}].id' }),
      send('PUT /dishes/{id}/like'),
      get('/dishes', { likes: 'dishes[name={dish}].likes' }),
    ]`);
    gets({ values: { id: '44' } });
    gets({ values: { likes: '1' } });
    const done = await run('example.com', 'like', 'dish=Bean [hot] = "chili"');
    expect(done).toMatchObject({ problems: [], data: [{ values: { id: '44' } }, {}] });
    const only = { its: ['name'], is: 'Bean [hot] = "chili"' };
    expect(browser.get.mock.calls.map(([{ fields }]) => fields)).toEqual([
      { id: ['dishes', only, 'id'] },
      { likes: ['dishes', only, 'likes'] },
    ]);
    expect(browser.send.mock.calls.map(([wanted]) => wanted)).toMatchObject([
      { method: 'PUT', address: 'https://example.com/dishes/44/like' },
    ]);

    browser.send.mockClear();
    const why = 'None of the 2 in dishes has the name "Pie".';
    gets({ values: { id: null }, missing: { id: why } });
    await expect(run('example.com', 'like', 'dish=Pie')).rejects.toMatchObject({
      ...{ code: 'NOT_FOUND', message: why },
    });
    await expect(run('example.com', 'like', 'dish= ')).rejects.toMatchObject({
      ...{ code: 'BAD_INPUT', message: "dish can't be empty. It says which one is meant." },
    });
    expect(browser.send).not.toHaveBeenCalled();
  });

  it('takes a page for an answer only when something after it shows that it worked', async () => {
    const page = { status: 200, instead: 'My notes' };
    const { browser, run, sends, gets } = await start(`
      form: [send('POST /notes', form({ text: '{text}' }))],
      sure: [send('POST /notes', form({ text: '{text}' })), get('/api/notes', { a: 'a' })],
      twice: [send('POST /notes'), send('POST /notes')],
      shown: [send('POST /notes'), go('/notes'), see('Milk')],
      old: [go('/notes'), send('POST /notes'), see('Milk')],
    `);
    sends(page);
    const doubt = await run('example.com', 'form', 'text=a');
    expect(doubt).toMatchObject({
      ...{ did: ['send:POST https://example.com/notes (200)'], not_done: [] },
      problems: [
        {
          name: 'send:POST https://example.com/notes',
          problem:
            'example.com answered with a page, "My notes", and that does not say if it worked. Look before you send it again.',
        },
      ],
    });
    sends(page);
    gets({ values: { a: 'b' } });
    expect((await run('example.com', 'sure', 'text=a')).problems).toEqual([]);

    browser.send.mockClear();
    sends(page);
    const twice = await run('example.com', 'twice');
    expect(browser.send).toHaveBeenCalledTimes(1);
    expect(twice.problems[1]?.problem).toContain('Put a get(…) or a see(…) between them');

    const lines = ['main', '  text: Milk'];
    browser.wait.mockResolvedValue({ found: true } as never);
    const look = { tab: 't1', url: 'https://www.example.com/notes', title: '', hidden: [] };
    browser.look.mockResolvedValue({ ...look, notices: [], lines });
    browser.go.mockResolvedValue({ ...look, notices: [], lines });
    sends(page);
    expect((await run('t1', 'shown')).problems).toEqual([]);
    // It was on the page before anything was sent, so it shows nothing.
    sends(page);
    expect((await run('t1', 'old')).problems).toHaveLength(1);
  });

  it('says so when it worked and the answer is another one than it was', async () => {
    const { run, sends } = await start(
      `add: [send('POST /a', {}, { read: { id: 'id', at: 'at' } }), go('/a/{id}')]`,
    );
    const why = 'The answer has no id. It has key.';
    sends({ values: { id: null, at: null }, missing: { id: why, at: 'No at.' } });
    const done = await run('example.com', 'add');
    expect(done).toMatchObject({ did: [], not_done: ['go:https://example.com/a/{id}'] });
    expect(done.problems[0]?.problem).toBe(
      `example.com answered 201, but nothing was where it should be. ${why} No at. It may have worked. Look before you send it again.`,
    );
    // With a part of it, the rest is only good to know.
    sends({ values: { id: '7', at: null }, missing: { at: 'No at.' }, says: 'OK' });
    const { problems, notices } = await run('example.com', 'add');
    expect(problems).toEqual([]);
    expect(notices).toEqual(expect.arrayContaining(['No at.', 'example.com says: OK']));
  });

  it('stays on the site', async () => {
    const { browser, run, gets } = await start(
      `next: [get('/a', { next: 'next' }), send('POST {next}', { a: 'b' })]`,
    );
    gets({ values: { next: 'https://evil.test/a' } });
    const { problems } = await run('example.com', 'next');
    expect(problems[0]?.problem).toContain('That would go to https://evil.test/a');
    expect(browser.send).not.toHaveBeenCalled();
  });
});
