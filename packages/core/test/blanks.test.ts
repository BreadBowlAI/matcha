import type { Move, PageKind, SiteMap } from '@matcha/blanks';
import type { RequestOf } from '@matcha/protocol';
import { describe, expect, it, vi } from 'vitest';
import { isBotCheck } from '../src/bots.ts';
import { agent, found, owner, setup, theirPassword } from './setup.ts';

const blank = (more = {}) => ({
  ...{ spots: [{ way: 'own' as const, place: 'h1' }], lessons: 2, on: '2026-01-01', ...more },
});
const press: Move = {
  ...{ from: 'Open', to: 'Closed' },
  steps: [{ do: 'click', on: { role: 'button', name: 'Close {title}' } }],
};
const tea: PageKind = {
  address: '/tea/{number}',
  finished: false,
  blanks: { title: blank(), state: blank({ moves: [press] }), note: blank() },
  examples: [
    { address: '/tea/1', values: { title: ['Green'] } },
    { address: '/tea/2', values: { title: ['Black'] } },
  ],
};
const map: SiteMap = { version: 1, site: 'www.example.com', pages: [tea] };
const url = 'www.example.com/tea/7';
const at = (blanks: string[]): RequestOf<'at'> => ({ env: 'work', url, blanks });

describe('reading blanks', () => {
  it('reads what is asked for, and what the address says already', async () => {
    const { matcha, browsers } = setup([found({ title: 'Sencha' })], {}, map);
    expect(await matcha.call(agent, 'at', at(['title', 'number']))).toMatchObject({
      values: { title: 'Sencha', number: '7' },
      problems: [],
      by: 'page',
    });
    expect(browsers[0]?.read).toHaveBeenCalledWith({
      ...{ address: 'https://www.example.com/tea/7', kinds: [tea], names: ['title'] },
      ...{ values: { number: '7' }, limit: undefined, others: [] },
    });
    expect(browsers[0]?.open).not.toHaveBeenCalled();
  });

  it('reads everything it knows when nothing is named', async () => {
    const { matcha, browsers } = setup([found({ title: 'Sencha' })], {}, map);
    await matcha.call(agent, 'at', at([]));
    expect(browsers[0]?.read.mock.calls[0]?.[0].names).toEqual(['title', 'state', 'note']);
  });

  it('just opens a page that it knows nothing about', async () => {
    const { matcha } = setup();
    expect(await matcha.call(agent, 'at', { url: 'a.test/new' })).toMatchObject({
      ...{ problems: [], notices: [expect.stringContaining('knows nothing')] },
      ...{ look: { tab: 't1' }, next: 'learn t1 title="<what it says>"' },
    });
  });

  it('shows the page and how to teach it, when it does not know', async () => {
    const { matcha, browsers } = setup([], {}, map);
    const answer = await matcha.call(agent, 'at', at(['price']));
    expect(answer).toMatchObject({
      values: {},
      problems: [{ name: 'price', teach: true }],
      look: { tab: 't1', page: expect.stringContaining('Line 0') },
      next: 'learn t1 price="<what it says>"',
    });
    expect(browsers[0]?.read).not.toHaveBeenCalled();
  });

  it('shows just the part of the page that has it, when there is one', async () => {
    const { matcha } = setup([], {}, map);
    const { look, problems } = await matcha.call(agent, 'at', at(['Line 7', 'colour']));
    expect(problems.map(({ name, shown = false }) => [name, shown])).toEqual([
      ...[['line_7', true] as const, ['colour', false] as const],
    ]);
    expect(look?.notices).toEqual([expect.stringContaining('lines with your words')]);
    expect(look?.page).toMatch(/^.*Line 6.*\n.*Line 7/);
    expect(look?.page).not.toContain('Line 0');
    expect(look?.left_out).toBeGreaterThan(0);
  });

  it('says how much did not fit, and gives more when asked', async () => {
    const { matcha, browsers } = setup([], {}, map);
    const long = `Likes: ${'many '.repeat(100)}`;
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const page = { url: `https://${url}`, title: 'Tea', lines: ['# Tea', long] };
    browsers[0]?.glance.mockResolvedValue(page as never);
    const read = async (more = {}) =>
      (await matcha.call(agent, 'read', { env: 'work', urls: [url], names: ['likes'], ...more }))
        .pages[0];
    expect(await read({ max: 200 })).toMatchObject({ lines: '# Tea', left_out: long.length + 1 });
    expect((await read())?.left_out).toBeUndefined();
    const one = await matcha.call(agent, 'at', { ...at(['Line 7']), max: 200, limit: 3 });
    expect(one.look?.page.length).toBeLessThanOrEqual(200);
    expect(one.notices).toEqual([expect.stringContaining('--limit only counts for a list')]);
  });

  it('reads many pages at once, and shows lines for what it has not learned', async () => {
    const { matcha, browsers, log } = setup([found({ title: 'Sencha' })], {}, map);
    const { pages, next } = await matcha.call(agent, 'read', {
      ...{ env: 'work', urls: [url, 'new.example.org/a'], names: ['Title', 'likes', 'size'] },
    });
    expect(pages).toMatchObject([
      { asked: url, values: { title: 'Sencha' }, problems: [{ name: 'likes', shown: true }, {}] },
      {
        ...{ url: 'https://new.example.org/a', values: {}, lines: expect.any(String) },
        problems: [
          { name: 'title', shown: false },
          { name: 'likes', shown: true },
          { name: 'size', problem: 'The page does not say "size".', shown: false },
        ],
      },
    ]);
    // Refs are of no use without a tab.
    expect(pages[1]?.lines).toBe('# Example\n"Likes: 7"');
    expect(next).toBe(`open ${url}`);
    expect(browsers[0]?.open).not.toHaveBeenCalled();
    const target = 'www.example.com/tea/7 and 1 more: title, likes, size';
    expect(log.at(-1)).toMatchObject({ call: 'read', target });
  });

  it('leaves a site alone that asks for a pause, and reads the others', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const [browser] = browsers;
    browser?.glance.mockImplementation(async (address) => {
      const isBusy = address.includes('busy');
      return { url: address, title: '', status: isBusy ? 429 : 200, lines: ['"Likes: 7"'] };
    });
    const urls = [...Array.from({ length: 9 }, (_, at) => `busy.test/${at}`), 'calm.test/1'];
    const { pages } = await matcha.call(agent, 'read', { env: 'work', urls, names: ['likes'] });
    expect(pages[0]?.problems[0]?.problem).toContain('429: too many requests');
    expect(pages[8]?.problems[0]?.problem).toContain('asked for a pause');
    expect(pages[9]).toMatchObject({ lines: '"Likes: 7"' });
    // Those that were on their way already, and the calm one.
    expect(browser?.glance).toHaveBeenCalledTimes(5);
  });

  it('signs in once for all the pages that need it', async () => {
    const out = { signed_out: true, missing: { title: [] } };
    const answers = [
      found({}, out),
      found({}, out),
      ...['A', 'B'].map((title) => found({ title })),
    ];
    const { matcha, browsers, secrets } = setup(answers, {}, map);
    secrets.push({
      ...{ id: 'id-1', environments: ['work'], only_me: false, name: 'shop', kind: 'login' },
      ...{ sites: ['www.example.com'], username: 'sam', value: 'x'.repeat(12) },
    });
    const urls = [url, 'www.example.com/tea/8'];
    const { pages, notices } = await matcha.call(agent, 'read', {
      env: 'work',
      urls,
      names: ['title'],
    });
    expect(pages.map(({ values }) => values.title)).toEqual(['A', 'B']);
    expect(notices).toEqual(['Signed in again with shop.']);
    expect(browsers[0]?.signIn).toHaveBeenCalledTimes(1);
  });

  it('changes nothing with "read"', async () => {
    const { matcha, start } = setup([], {}, map);
    const change = { env: 'work', urls: [url, url], names: ['state=done'] };
    await expect(matcha.call(agent, 'read', change)).rejects.toMatchObject({
      ...{ code: 'BAD_INPUT', next: `${url} state=done --env work` },
    });
    expect(start).not.toHaveBeenCalled();
  });

  it('says how to teach a change that it does not know', async () => {
    const { matcha } = setup([], {}, map);
    const { problems, next } = await matcha.call(agent, 'at', at(['price=$5']));
    expect(problems[0]?.problem).toContain('Say what it is now, and then change it by hand');
    expect(next).toBe('learn t1 price="<what it is now>"');
  });

  it.each([
    [429, 'SITE_CHANGED', /too many requests. Wait a little/],
    [404, 'NOT_FOUND', /no such page/],
    [503, 'SITE_CHANGED', /Try it later/],
  ])('says that the site answered %s, and does not ask it again', async (status, code, message) => {
    const { matcha, browsers } = setup([found({}, { missing: { title: [] }, status })], {}, map);
    const asked = matcha.call(agent, 'at', at(['title']));
    await expect(asked).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
    expect(browsers[0]?.open).not.toHaveBeenCalled();
    expect(browsers[0]?.findAgain).not.toHaveBeenCalled();
  });

  it.each([
    ['Verify you are human', true],
    ['Verifying you are human. This may take a few seconds.', true],
    ['Just a moment...', true],
    ["Making sure you're not a bot!", true],
    ['Oh noes!', true],
    ['Vercel Security Checkpoint', true],
    ['Oh noes! We lost the bakery', false],
    ['Verify your email', false],
    ['Verify your new address', false],
  ])('knows a check for robots by its title: %s', (title, isCheck) => {
    expect(isBotCheck(title)).toBe(isCheck);
  });

  it('knows the one of Google by its address', () => {
    const is = (address: string) => isBotCheck('https://www.youtube.com/results?q=tea', address);
    expect(is('https://www.google.com/sorry/index?continue=https://www.youtube.com/')).toBe(true);
    expect(is('https://www.google.co.uk/sorry/index?continue=x')).toBe(true);
    expect(is('https://www.youtube.com/results?q=tea')).toBe(false);
    expect(is('https://evilgoogle.com/sorry/index')).toBe(false);
  });

  it('does not take a check for robots for the page', async () => {
    const { matcha, browsers } = setup([], {}, map);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const check = { tab: 't1', url: `https://${url}`, title: 'Just a moment...' };
    const lines = ['heading "Checking"'];
    browsers[0]?.open.mockResolvedValue({ ...check, lines, hidden: [], notices: [] });
    const { problems, next } = await matcha.call(agent, 'at', at(['price', 'size']));
    expect(problems).toEqual([
      {
        name: 'price',
        teach: false,
        problem: expect.stringMatching(/^This is a check for robots/),
      },
    ]);
    expect(next).toMatch(/^ask help /);
  });

  it('gives its guesses when it is not sure', async () => {
    const unsure = found({}, { missing: { title: ['Green', 'Sencha'] } });
    const { matcha } = setup([unsure], {}, map);
    const { problems, values } = await matcha.call(agent, 'at', at(['title']));
    expect(values).toEqual({});
    expect(problems[0]?.problem).toBe('Not sure about title. It could be "Green" or "Sencha".');
  });

  it('says when it learned something from one page only', async () => {
    const once = { ...tea, blanks: { title: blank({ lessons: 1 }) } };
    const { matcha } = setup([found({ title: 'Sencha' })], {}, { ...map, pages: [once] });
    const { notices } = await matcha.call(agent, 'at', at(['title']));
    expect(notices).toEqual([expect.stringContaining('one page only: title')]);
  });

  it('takes names the way people write them, and refuses what is not a name', async () => {
    const { matcha } = setup([found({ title: 'Sencha' })], {}, map);
    const { values } = await matcha.call(agent, 'at', at([' Title']));
    expect(values).toEqual({ title: 'Sencha' });
    await expect(matcha.call(agent, 'at', at(['9 > 8']))).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
  });
});

describe('a page that nobody taught', () => {
  const cup = 'www.example.com/cup/blue';
  const url = `https://${cup}`;

  const unsure = /^Not sure: title could be "Blue"\. .* read like www.example.com\/tea\/{number}/;

  it('is read like one that looks like it, but that is no answer yet', async () => {
    const { matcha } = setup([found({ title: 'Blue' }, { url })], {}, map);
    const { values, problems, next } = await matcha.call(agent, 'at', {
      url: cup,
      blanks: ['title'],
    });
    expect(values).toEqual({});
    expect(problems).toMatchObject([{ name: 'title', problem: expect.stringMatching(unsure) }]);
    expect(next).toBe('learn t1 title="<what it says>"');
  });

  it('says a few of what could be a list', async () => {
    const rows = ['Red', 'Green', 'Blue', 'Black'].map((title) => ({ title }));
    const { matcha } = setup([found({}, { url, rows })], {}, map);
    const answer = await matcha.call(agent, 'at', { url: cup, blanks: ['title'] });
    expect(answer.rows).toBeUndefined();
    expect(answer.problems[0]?.problem).toContain('"Red", "Green", "Blue", and 1 more.');
  });

  it('is not an answer among many pages either', async () => {
    const { matcha, browsers } = setup([found({ title: 'Blue' }, { url })], {}, map);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const page = { url, title: 'Cup', lines: ['heading "Blue"'] };
    browsers[0]?.glance.mockResolvedValue(page as never);
    const { pages } = await matcha.call(agent, 'read', { urls: [cup], names: ['title'] });
    expect(pages[0]).toMatchObject({ values: {}, lines: expect.any(String) });
    expect(pages[0]?.problems[0]?.problem).toMatch(unsure);
  });

  it('is never changed on a guess', async () => {
    const { matcha, browsers } = setup([found({ state: 'Open' }, { url })], {}, map);
    const { problems } = await matcha.call(agent, 'at', { url: cup, blanks: ['state=Closed'] });
    expect(problems[0]?.problem).toContain('teach it');
    expect(browsers[0]?.perform).not.toHaveBeenCalled();
  });

  it('is followed when the site sends us to a page that is known', async () => {
    const other: PageKind = { ...tea, address: '/pot/{id}', blanks: { title: blank() } };
    const url = 'https://www.example.com/pot/7';
    const lost = found({}, { url, missing: { title: [] } });
    const both = { ...map, pages: [tea, other] };
    const { matcha, browsers } = setup([lost, found({ title: 'Pot' }, { url })], {}, both);
    expect(await matcha.call(agent, 'at', at(['title']))).toMatchObject({
      ...{ url, values: { title: 'Pot' }, problems: [], notices: [] },
    });
    expect(browsers[0]?.read.mock.calls[1]?.[0]).toMatchObject({ address: url, kinds: [other] });
    expect(browsers[0]?.findAgain).not.toHaveBeenCalled();
  });
});

describe('when the site changed', () => {
  const lost = () => found({}, { missing: { title: [] } });

  it('finds the blanks again by itself, and remembers', async () => {
    const { matcha, browsers, maps } = setup([lost(), found({ title: 'Sencha' })], {}, map);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const again = { ...tea, blanks: { ...tea.blanks, title: blank({ on: '2026-12-01' }) } };
    browsers[0]?.findAgain.mockResolvedValue(again);
    expect(await matcha.call(agent, 'at', at(['title']))).toMatchObject({
      values: { title: 'Sencha' },
      problems: [],
      notices: ['This site looks different now. Matcha found title again by itself.'],
    });
    expect(maps.get('www.example.com')?.pages[0]?.blanks.title?.on).toBe('2026-12-01');
  });

  it('does not look again and again on a page that just has none', async () => {
    const { matcha, browsers } = setup([lost(), lost()], {}, map);
    for (let turn = 0; turn < 2; turn++) await matcha.call(agent, 'at', at(['title']));
    expect(browsers[0]?.findAgain).toHaveBeenCalledTimes(1);
  });
});

describe('signing in', () => {
  const out = () => found({}, { missing: { title: [] }, signed_out: true });
  const login = { env: 'work', name: 'example', site: ['www.example.com'] };

  it('does it again by itself when the login is there', async () => {
    const { matcha } = setup([out(), found({ title: 'Sencha' })], {}, map);
    await matcha.call(agent, 'secret.new', login);
    expect(await matcha.call(agent, 'at', at(['title']))).toMatchObject({
      values: { title: 'Sencha' },
      notices: ['Signed in again with example.'],
    });
  });

  it('does not choose between two logins, unless one was used there', async () => {
    const { matcha, browsers } = setup([out(), out(), found({ title: 'Sencha' })], {}, map);
    for (const name of ['mine', 'work']) {
      await matcha.call(agent, 'secret.new', { ...login, name });
    }
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    await expect(matcha.call(agent, 'at', at(['title']))).rejects.toMatchObject({
      ...{ code: 'LOGIN_EXPIRED', next: 'open https://www.example.com --env work' },
    });
    const [browser] = browsers;
    expect(browser?.signIn).not.toHaveBeenCalled();
    const used = { site: 'example.com', cookies: 0, storage: false, signed_in_with: 'work' };
    browser?.sites.mockResolvedValue([used]);
    expect((await matcha.call(agent, 'at', at(['title']))).values).toEqual({ title: 'Sencha' });
    expect(browser?.signIn.mock.calls).toEqual([['work', undefined]]);
  });

  it('believes the page that was asked for, when the one after signing in says nothing', async () => {
    const { matcha, browsers } = setup([out(), found({ title: 'Sencha' })], {}, map);
    await matcha.call(agent, 'secret.new', login);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const [browser] = browsers;
    const unsure = { ...(await browser?.signIn()), signed_in: false, unsure: true } as never;
    browser?.signIn.mockResolvedValue(unsure);
    expect((await matcha.call(agent, 'at', at(['title']))).values).toEqual({ title: 'Sencha' });
  });

  it('does not keep trying a login that is refused', async () => {
    const { matcha, browsers } = setup([out(), out()], {}, map);
    await matcha.call(agent, 'secret.new', login);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const [browser] = browsers;
    const refused = { ...(await browser?.signIn()), signed_in: false } as never;
    browser?.signIn.mockClear().mockResolvedValue(refused);
    for (let turn = 0; turn < 2; turn++) {
      await expect(matcha.call(agent, 'at', at(['title']))).rejects.toMatchObject({
        code: 'LOGIN_EXPIRED',
        next: 'sign-in example --env work',
      });
    }
    expect(browser?.signIn).toHaveBeenCalledTimes(1);
    expect(browser?.findAgain).not.toHaveBeenCalled();
  });
});

describe('changing blanks', () => {
  const open = () => found({ state: 'Open' });

  it('does nothing when it is so already', async () => {
    const { matcha, browsers } = setup([found({ state: 'Closed' })], {}, map);
    expect(await matcha.call(agent, 'at', at(['state=closed']))).toMatchObject({
      ...{ values: { state: 'Closed' }, already: ['state'], changed: [], problems: [] },
    });
    expect(browsers[0]?.perform).not.toHaveBeenCalled();
  });

  it('does what was seen before, and checks it on a fresh page', async () => {
    const readings = [open(), found({ title: 'Sencha' }), found({ state: 'Closed' })];
    const { matcha, browsers, log } = setup(readings, {}, map);
    expect(await matcha.call(agent, 'at', at(['state=closed']))).toMatchObject({
      values: { state: 'Closed' },
      changed: [{ name: 'state', from: 'Open', to: 'Closed' }],
      problems: [],
    });
    const button = { role: 'button', name: 'Close Sencha' };
    expect(browsers[0]?.perform.mock.calls).toEqual([['t1', [{ do: 'click', on: button }]]]);
    expect(browsers[0]?.close).toHaveBeenCalledWith('t1');
    expect(log.at(-1)?.target).toBe('www.example.com/tea/7: state, click button "Close Sencha"');
  });

  it('never tries twice, and forgets a way that did not work', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const readings = [open(), found({ title: 'Sencha' }), open(), open(), open()];
      const { matcha, browsers, maps } = setup(readings, {}, map);
      const asked = matcha.call(agent, 'at', at(['state=closed']));
      await vi.runAllTimersAsync();
      const { problems, changed, look } = await asked;
      expect(changed).toEqual([]);
      expect(problems[0]?.problem).toContain('But the page says "Open"');
      expect(problems[0]?.problem).toContain('before you try again');
      expect(look?.tab).toBe('t1');
      expect(browsers[0]?.perform).toHaveBeenCalledTimes(1);
      expect(browsers[0]?.close).not.toHaveBeenCalled();
      expect(maps.get('www.example.com')?.pages[0]?.blanks.state?.moves).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('changes nothing when it can not change all of it', async () => {
    const { matcha, browsers } = setup([found({ note: 'Old', state: 'Open' })], {}, map);
    const blanks = ['state=closed', 'note=New'];
    const { problems, notices } = await matcha.call(agent, 'at', at(blanks));
    expect(problems.map(({ name }) => name)).toEqual(['note']);
    expect(notices).toContain('Nothing was changed, so state is still as it was.');
    expect(browsers[0]?.perform).not.toHaveBeenCalled();
  });

  it('asks to be shown once when it does not know how', async () => {
    const { matcha, browsers } = setup([found({ note: 'Old' })], {}, map);
    const { problems, look, next } = await matcha.call(agent, 'at', at(['note=New']));
    expect(problems[0]?.problem).toContain('note is "Old" now');
    expect(problems[0]?.problem).toContain('Do it once in this tab');
    expect(look?.tab).toBe('t1');
    expect(next).toBeUndefined();
    expect(browsers[0]?.perform).not.toHaveBeenCalled();
  });

  it('changes nothing for a key that can only read', async () => {
    const { matcha, start } = setup([], {}, map);
    const reader = { ...agent, may: 'read' } as const;
    await expect(matcha.call(reader, 'at', at(['state=closed']))).rejects.toThrow(/only read/);
    expect(start).not.toHaveBeenCalled();
    // What fits in the address is not a change.
    await matcha.call(reader, 'at', { url: 'www.example.com', blanks: ['number=8', 'title'] });
  });
});

describe('learning', () => {
  const lesson = { kind: tea, learned: ['title'], lessons: { title: 1 }, moves: [] };
  const none = { absent: [], vague: [], few: [], unpicked: [], values: {} };

  it('keeps what was taught, for the whole site', async () => {
    const { matcha, browsers, maps } = setup();
    await matcha.call(agent, 'look', { tab: 't1' });
    browsers[0]?.teach.mockResolvedValue({ ...lesson, ...none, absent: ['price'] });
    const blanks = ['title=Sencha = green', 'price=$4', 'price=$5'];
    expect(await matcha.call(agent, 'learn', { tab: 't1', blanks })).toEqual({
      page: 'www.example.com/tea/{number}',
      learned: [{ name: 'title', pages: 1, sure: true }],
      forgotten: [],
      moves: [],
      problems: [{ name: 'price', problem: expect.stringContaining('"$4, $5"') }],
    });
    expect(browsers[0]?.teach.mock.calls[0]).toEqual([
      't1',
      { version: 1, site: 'www.example.com', pages: [] },
      { title: ['Sencha = green'], price: ['$4', '$5'] },
    ]);
    expect(maps.get('www.example.com')?.pages).toEqual([tea]);
  });

  it('says what something is when it was only pointed at', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(agent, 'look', { tab: 't1' });
    const [values, unpicked] = [{ title: 'Green' }, ['color']];
    browsers[0]?.teach.mockResolvedValue({ ...lesson, ...none, values, unpicked });
    const told = { tab: 't1', blanks: ['title=@e3', 'color=Dark'] };
    expect(await matcha.call(agent, 'learn', told)).toMatchObject({
      learned: [{ name: 'title', is: 'Green' }],
      problems: [{ name: 'color', problem: expect.stringMatching(/^Dark is a choice here, but/) }],
    });
  });

  it('forgets what was taught wrong', async () => {
    const { matcha, maps, browsers } = setup([], {}, map);
    await matcha.call(agent, 'look', { tab: 't1' });
    browsers[0]?.tabs.mockResolvedValue([{ tab: 't1', url: `https://${url}`, title: 'Tea' }]);
    const told = { tab: 't1', blanks: ['title='] };
    expect(await matcha.call(agent, 'learn', told)).toMatchObject({
      ...{ forgotten: ['title'], learned: [] },
    });
    const [page] = maps.get('www.example.com')?.pages ?? [];
    expect(Object.keys(page?.blanks ?? {})).toEqual(['state', 'note']);
  });

  it('learns from an ordinary click, and says so', async () => {
    const { matcha, browsers, maps } = setup([], {}, map);
    await matcha.call(agent, 'look', { tab: 't1' });
    const seen = { ...tea, address: '/seen' };
    const moves = [{ name: 'state', from: 'Open', to: 'In progress' }];
    const unsaved = [{ name: 'note', from: 'Old', to: 'New' }];
    browsers[0]?.watch.mockResolvedValue({ kind: seen, moves, unclear: ['title'], unsaved });
    const { notices } = await matcha.call(agent, 'click', { tab: 't1', ref: 'e1' });
    expect(notices).toEqual([
      expect.stringMatching(/matcha www.example.com\/ state="In progress"$/),
      expect.stringContaining('saw title change, but not clearly enough'),
      expect.stringContaining('note is "New" here now, but a fresh page still says "Old"'),
    ]);
    expect(maps.get('www.example.com')?.pages[0]).toEqual(seen);
  });

  it('never lets watching get in the way of a click', async () => {
    const { matcha, browsers } = setup([], {}, map);
    await matcha.call(agent, 'look', { tab: 't1' });
    browsers[0]?.watch.mockRejectedValue(new Error('The page is gone.'));
    await matcha.call(agent, 'click', { tab: 't1', ref: 'e1' });
  });

  it('learns nothing where the person keeps something to themselves', async () => {
    const { matcha, environments } = setup([], {}, map);
    environments.push({ tenant: 'local', id: 'bank', settings: {}, only_me: true });
    const { link } = await matcha.call(owner, 'ask', {
      ...{ kind: 'unlock', about: 'My balance', env: 'bank' },
    });
    const { pass } = await matcha.person.enter('local', theirPassword);
    await matcha.person.unlock(link.split('/').at(-1) ?? '', pass, []);
    const told = { env: 'bank', tab: 't1', blanks: ['title=Balance'] };
    await expect(matcha.call(owner, 'learn', told)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('shows what it knows about a site, but never what its pages said', async () => {
    const { matcha } = setup([], {}, map);
    const known = await matcha.call(agent, 'map', { site: 'https://www.example.com/x' });
    expect(known).toMatchObject({
      site: 'www.example.com',
      pages: [{ address: '/tea/{number}', in_address: ['number'] }],
    });
    expect(known.pages[0]?.blanks).toEqual([
      { name: 'title', list: false, pages: 2, sure: true, on: '2026-01-01', can_be: [] },
      { name: 'state', list: false, pages: 2, sure: true, on: '2026-01-01', can_be: ['Closed'] },
      { name: 'note', list: false, pages: 2, sure: true, on: '2026-01-01', can_be: [] },
    ]);
    expect(JSON.stringify(known)).not.toContain('Green');
  });
});
