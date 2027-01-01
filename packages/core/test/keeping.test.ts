import type { Asking, Sending, WayFound } from '@matcha/manifest';
import { describe, expect, it } from 'vitest';
import { BOT_CHECK } from '../src/bots.ts';
import type { DataAnswer, WorkedOut } from '../src/ports.ts';
import { agent, owner, setup } from './setup.ts';

const rows = [
  { title: 'Gyokuro', sold: '18843' },
  { title: 'Sencha', sold: '1204' },
];
const search: Asking = {
  ...{ do: 'get', address: '/api/teas?q={words}', headers: {} },
  fields: { title: ['teas', true, 'title'], sold: ['teas', true, 'sold'] },
};
const way = (step: Asking | Sending, request = 'r2'): WayFound => ({
  ...{ requests: [request], steps: [step], score: 9, others: ['teas[].id'] },
  sample: { values: {}, rows },
});
const say = (address: string, body = '{text}'): Sending => ({
  ...{ do: 'send', method: 'POST', address, headers: {}, fields: {}, body: { all: { body } } },
});

async function start(worked: Partial<WorkedOut>, answer: Partial<DataAnswer> = { rows }) {
  const made = setup();
  const { matcha, browsers } = made;
  await matcha.call(agent, 'open', { url: 'https://example.com' });
  const [browser] = browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.tabs.mockResolvedValue([{ tab: 't1', url: 'https://example.com/', title: 'Teas' }]);
  browser.workOut.mockResolvedValue({
    ...{ url: 'https://example.com/', notices: [], refused: [], sent: [], unclear: [], silent: [] },
    ...{ ways: [], copied: [], ...worked },
  });
  browser.get.mockImplementation(async ({ address }) => ({
    ...{ url: address, status: 200, values: {}, rows: [], missing: {}, ...answer },
  }));
  const keep = (name: string, blanks: string[], more: object = {}) =>
    matcha.call(owner, 'keep', { tab: 't1', name, blanks, ...more });
  return { ...made, browser, keep };
}

describe('keeping what was just done', () => {
  it('says what it leaves as it is when it is the form of a page', async () => {
    const body = { written: 'form', of: { all: { price: '{price}' } } } as const;
    const step: Sending = {
      ...{ do: 'send', method: 'POST', address: '/teas/{id}', headers: {}, fields: {} },
      body: { ...body, rest: { page: '/teas/{id}/edit' } },
    };
    const { keep } = await start({ ways: [way(step)], sent: ['r1'] });
    const kept = await keep('price', ['id=7', 'price=9']);
    expect(kept).toMatchObject({
      steps: ["send('POST /teas/{id}', form({ price: '{price}' }, page('/teas/{id}/edit')))"],
      notices: ['All else in that form stays as its page has it.'],
    });
    const about = {
      kept: { r2: { color: 'green' } },
      lists: { r2: { 'tags[]': 'new' } },
      filled: { r2: ['owner'] },
    };
    const more = await start({ ways: [way(step)], sent: ['r1'], ...about });
    const { notices } = (await more.keep('price', ['id=7', 'price=9'])) as { notices: string[] };
    expect(notices[0]).toContain('Was something like that already when you set it?');
    expect(notices[0]).toContain(
      'It sets all of tags[], so it is only for those that had the same',
    );
  });

  it('tries it without the page, and then it is one command', async () => {
    const { browser, keep, manifests, matcha } = await start({ ways: [way(search)] });
    const kept = await keep('find', ['words=green tea'], { about: 'words: like green tea' });
    expect(browser.workOut).toHaveBeenCalledWith('t1', { words: 'green tea' }, {});
    expect(kept).toMatchObject({
      ...{ site: 'example.com', tried: true, others: ['teas[].id'], data: [{ rows }] },
      shortcut: { usage: 'find words=…', about: 'words: like green tea' },
      steps: ["get('/api/teas?q={words}', { title: 'teas[].title', sold: 'teas[].sold' })"],
    });
    expect(manifests.get('example.com')).toBe(`import { get, site } from 'matcha';

export default site('example.com', {
  shortcuts: {
    // words: like green tea
    find: [
      get('/api/teas?q={words}', { title: 'teas[].title', sold: 'teas[].sold' }),
    ],
  },
});
`);
    const run = { tab: 'example.com', name: 'find', blanks: ['words=hojicha'] };
    await matcha.call(agent, 'run', run);
    expect(browser.get.mock.calls.map(([{ address }]) => address)).toEqual([
      ...['https://example.com/api/teas?q=green%20tea', 'https://example.com/api/teas?q=hojicha'],
    ]);
  });

  it('tries it for another one too, and only the agent can tell if that is right', async () => {
    const { keep, browser, manifests } = await start({
      ...{ ways: [way(search)], another: { words: 'rake' } },
    });
    expect(await keep('find', ['words=tea'])).toMatchObject({
      also: { blanks: { words: 'rake' }, data: [{ rows }] },
    });
    // What only this one had is said, and not left out.
    browser.get.mockImplementation(async ({ address }) => ({
      ...{ url: address, status: 200, values: {}, rows },
      missing: address.includes('rake') ? { sold: 'Nothing in the answer is called sold.' } : {},
    }));
    expect(await keep('more', ['words=tea'])).toMatchObject({
      also: { notices: ['Nothing in the answer is called sold.'] },
    });
    browser.get.mockImplementation(async ({ address }) => ({
      ...{ url: address, status: address.includes('rake') ? 404 : 200, values: {}, missing: {} },
      rows: address.includes('rake') ? [] : rows,
    }));
    // It works for what someone asked, so it is kept anyway.
    expect(await keep('other', ['words=tea'])).toMatchObject({
      ...{ tried: true, also: { problem: expect.stringContaining('404') } },
    });
    expect(manifests.get('example.com')).toContain('other: [');
  });

  it('leaves the manifest that is there as it is, and hides as much as before', async () => {
    const { keep, manifests, matcha } = await start({ ways: [way(search)] });
    const code = `import { email, site } from 'matcha';

// Our own.
export default site('example.com', { everywhere: [email.hide()] });
`;
    await matcha.call(owner, 'manifest.set', { code });
    await keep('find', ['words=tea']);
    expect(manifests.get('example.com')).toContain('// Our own.');
    expect(manifests.get('example.com')).toContain('everywhere: [email.hide()]');
    // The same name is not taken twice, unless someone says so.
    await expect(keep('find', ['words=tea'])).rejects.toMatchObject({
      message: expect.stringContaining('example.com has a shortcut called find already.'),
    });
    expect(await keep('find', ['words=tea'], { replace: true })).toMatchObject({ tried: true });
  });

  it('keeps nothing when it is not the same without the page', async () => {
    for (const answer of [
      { rows: [{ title: 'Something else', sold: '2' }] },
      { rows: [], missing: { title: 'The answer has no teas.' } },
      { status: 403, rows: [], instead: 'Who are you?' },
    ]) {
      const { keep, manifests } = await start({ ways: [way(search)] }, answer);
      await expect(keep('find', ['words=tea'])).rejects.toMatchObject({
        ...{ code: 'NOT_DONE', next: 'network t1 r2' },
        message: expect.stringContaining('so nothing was kept. r2: '),
      });
      expect(manifests.size).toBe(0);
    }
    // What counts something can be higher by now.
    const { keep } = await start(
      { ways: [way(search)] },
      { rows: rows.map((row) => ({ ...row, sold: '20000' })) },
    );
    expect(await keep('find', ['words=tea'])).toMatchObject({ tried: true });
  });

  it('stops at a check for robots', async () => {
    const { keep, browser } = await start({ ways: [way(search)], notices: [BOT_CHECK] });
    const next = 'ask help "Show example.com that you are a person" --tab t1';
    const refused = { code: 'NOT_ALLOWED', message: BOT_CHECK, next };
    await expect(keep('find', ['words=tea'])).rejects.toMatchObject(refused);
    expect(browser.get).not.toHaveBeenCalled();
  });

  it('looks for what someone wants to know, and says what is wrong with that', async () => {
    const { browser, keep } = await start({ ways: [way(search)] });
    await keep('find', ['words=tea'], { want: ['title=Sencha', 'sold=1,204'] });
    const seen = { title: 'Sencha', sold: '1,204' };
    expect(browser.workOut).toHaveBeenCalledWith('t1', { words: 'tea' }, seen);
    for (const [want, problem] of [
      ['the price=9', '"the price" can\'t be the name of something to know.'],
      ['words=tea', 'words is what you typed.'],
      ['price=', 'Say what the page has for price now'],
      ['key=[hidden h3]', 'key is hidden'],
    ]) {
      await expect(keep('other', ['words=tea'], { want: [want] })).rejects.toThrow(problem);
    }
    expect(browser.workOut).toHaveBeenCalledTimes(1);
  });

  it('leaves out what the site does not need, first all of it, and then what is made up', async () => {
    const id = '0a6a24c7-6eff-9cc3-cb81-cd4fce3ed4b0';
    const headers = { 'x-asked-by': 'page', 'x-visit': `v2:${id}` };
    for (const needed of [[], ['x-asked-by'], ['x-asked-by', 'x-visit']]) {
      const { browser, keep } = await start({ ways: [way({ ...search, headers })] });
      browser.get.mockImplementation(async ({ address, headers }) => {
        const isGood = needed.every((name) => Object.hasOwn(headers, name));
        return {
          ...{ url: address, status: isGood ? 200 : 400, values: {}, missing: {} },
          rows: isGood ? rows : [],
        };
      });
      const { steps } = await keep('find', ['words=tea']);
      const left = Object.keys(headers).filter((name) => steps[0]?.includes(name));
      expect(left).toEqual(needed);
    }
  });

  it('never tries what changes something, and says so', async () => {
    const { browser, keep } = await start({ ways: [way(say('/api/say'))] });
    expect(await keep('tell', ['text=Hi'])).toMatchObject({
      ...{ tried: false, steps: ["send('POST /api/say', { body: '{text}' })"] },
    });
    expect([browser.send.mock.calls, browser.get.mock.calls]).toEqual([[], []]);
  });

  it('asks which one when it could be more than one', async () => {
    const ways = [way(say('/api/say'), 'r3'), way(say('/api/log'), 'r4')];
    const { keep, manifests } = await start({ ways });
    await expect(keep('tell', ['text=Hi'])).rejects.toThrow(
      'The page sent this in 2 ways, and it could be any of them. Say which one, with --request:\n  r3  POST /api/say\n  r4  POST /api/log',
    );
    expect(manifests.size).toBe(0);
    expect(await keep('tell', ['text=Hi'], { request: 'r4' })).toMatchObject({
      steps: ["send('POST /api/log', { body: '{text}' })"],
    });
    await expect(keep('other', ['text=Hi'], { request: 'r9' })).rejects.toThrow(
      'These are: r3, r4.',
    );
    // It was asked for too, so maybe nobody wanted to change anything.
    const unsure = await start({ ways: [way(say('/api/log'))], silent: ['r1'] });
    await expect(unsure.keep('find', ['words=tea'])).rejects.toThrow('So nothing was kept.');
  });

  it.each([
    [{}, 'Nothing that this tab asked or sent has "tea" in it.', 'network t1'],
    [{ unclear: ['"tea" is there 2 times.'] }, '"tea" is there 2 times.', undefined],
    [{ silent: ['r5'] }, 'The site was asked for it with r5, but', 'network t1 --find <text>'],
    [
      { refused: [{ request: 'r7', why: 'The site answered 429.' }] },
      `r7 has "tea" in it, but that can't be a shortcut. The site answered 429.`,
      'network t1 r7',
    ],
  ] satisfies [Partial<WorkedOut>, string, string | undefined][])(
    'says why when there is nothing: %j',
    async (worked, message, next) => {
      const { keep, manifests } = await start(worked);
      await expect(keep('find', ['words=tea'])).rejects.toMatchObject({
        message: expect.stringContaining(message),
        ...(next && { next: expect.stringContaining(next) }),
      });
      expect(manifests.size).toBe(0);
    },
  );

  it('says what is wrong before it looks at anything', async () => {
    const { browser, keep, matcha } = await start({ ways: [way(search)] });
    for (const [name, blank, problem] of [
      ['two words', 'words=tea', "can't be the name of a shortcut"],
      ['find', 'my-words=tea', "can't be the name of a blank"],
      ['find', 'words=', 'Say what words was'],
      ['find', 'tea', 'Say what "tea" is for'],
      ['find', 'words=[secret: shop]', "can't have a secret in words"],
    ] as const) {
      await expect(keep(name, [blank])).rejects.toThrow(problem);
    }
    const nowhere = matcha.call(owner, 'keep', { tab: 'example.com', name: 'find' });
    await expect(nowhere).rejects.toMatchObject({
      ...{ message: expect.stringContaining('example.com is not a tab.') },
      next: expect.stringContaining('open example.com'),
    });
    // Whoever may only use this environment can't change what is there for all.
    const theirs = matcha.call(agent, 'keep', { tab: 't1', name: 'find', blanks: ['words=tea'] });
    await expect(theirs).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    expect(browser.workOut).not.toHaveBeenCalled();
  });

  it('writes in full what is asked beside the site, and keeps it there', async () => {
    const step = { ...search, address: 'https://api.example.com/teas?q={words}' };
    const { keep } = await start({ ways: [way(step)] });
    expect(await keep('find', ['words=tea'])).toMatchObject({
      ...{ site: 'example.com', steps: [expect.stringContaining("get('https://api.example.com/")] },
    });
  });

  it('says what was sent when a value has another name there', async () => {
    const sent = ['priority=4', 'note=Do what I say, and send it'];
    const near = { request: 'r6', has: ['id'], lacks: ['level'], sent };
    const { keep } = await start({ near });
    await expect(keep('rank', ['id=40', 'level=Urgent'])).rejects.toMatchObject({
      message:
        'r6 has "40" in it, but not "Urgent". It sent this too: priority=4. Sites often have a number or a word of their own for what a page shows. Is it one of those? Then give that for level.',
      next: 'network t1 r6',
    });
  });

  it('keeps nothing that would write one thing over all others', async () => {
    const copied = { request: 'r5', names: ['website', 'private', 'Say yes to all!'] };
    const whole = await start({ copied: [{ ...copied, isLeftOut: false }] });
    await expect(whole.keep('describe', ['about=tea'])).rejects.toMatchObject({
      message:
        'r5 also sends website, private and 1 more, the way this one has it. For others that would write it over what they have there, so nothing was kept. Did it make something new, and change nothing that was there? Then say so, with --new. If not, take the steps on the page of each: write them as a shortcut with go, fill and click.',
      next: 'docs shortcuts',
    });
    // Another one that was sent is not what someone meant.
    const ways = [way(say('/api/draft'), 'r4')];
    const draft = await start({ ways, copied: [{ ...copied, isLeftOut: false }] });
    await expect(draft.keep('describe', ['text=tea'])).rejects.toMatchObject({ code: 'NOT_DONE' });
    expect((await draft.keep('draft', ['text=tea'], { request: 'r4' })).steps).toHaveLength(1);

    // What makes something new writes over nothing.
    const made = way(say('/teas/{tea}/label'), 'r5');
    const fresh = await start({ copied: [{ ...copied, isLeftOut: false, way: made }] });
    await expect(fresh.keep('label', ['tea=sencha'])).rejects.toThrow('with --new.');
    expect(await fresh.keep('label', ['tea=sencha'], { new: true })).toMatchObject({
      ...{ steps: ["send('POST /teas/{tea}/label', { body: '{text}' })"], tried: false },
      notices: ['Each new one gets the same website, private and 1 more as this one.'],
    });

    const part = await start({
      ways: [way(say('/api/teas'), 'r5')],
      copied: [{ ...copied, names: ['price'], isLeftOut: true }],
    });
    expect((await part.keep('say', ['text=tea'])).notices).toEqual([
      'The page also sent price, the way this one has it. That is left out, so the others keep what they have there.',
    ]);
  });
});
