import { MatchaError, operations, type RequestOf } from '@matcha/protocol';
import type { PagesResult } from '@matcha/shortcuts';
import { describe, expect, it, vi } from 'vitest';
import { agent, owner, rowsOf, setup } from './setup.ts';

const find = { env: 'work', site: 'www.example.com', name: 'find', inputs: { q: 'jane' } };

describe('who may do what', () => {
  it('shows and uses only the environments a key covers', async () => {
    const { matcha } = setup();
    expect((await matcha.call(agent, 'status', {})).environments).toEqual([
      { env: 'work', temporary: false, only_me: false, open: false, tabs: [] },
    ]);
    const home = matcha.call(agent, 'look', { env: 'home', tab: 't1' });
    await expect(home).rejects.toMatchObject({ code: 'NOT_ALLOWED', next: 'status' });
    await expect(matcha.call(agent, 'env.new', { env: 'mine' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await matcha.call(owner, 'env.new', { env: 'mine' });
  });

  it('stops read-only keys from everything that changes something', async () => {
    const { matcha, start } = setup();
    const reader = { ...agent, may: 'read' } as const;
    await matcha.call(reader, 'look', { tab: 't1' });
    const act = { tab: 't1', ref: 'e1' };
    for (const [name, input] of [
      ['click', act],
      ['type', { ...act, text: 'hi' }],
      ['choose', { ...act, option: 'a' }],
      ['press', { tab: 't1', key: 'Enter' }],
      ['fill', { ...act, secret: 's' }],
      ['secret.new', { name: 's', site: ['example.com'] }],
      ['secret.save', { ...act, name: 's' }],
      ['shortcuts.save', { sheet: '' }],
      ['sign-in', { secret: 's' }],
      ['secret.share', { name: 's' }],
      ['request', { url: 'https://api.example.com' }],
      ['exec', { program: 'node' }],
      ['env.new', { env: 'x' }],
      ['env.delete', { env: 'work' }],
    ] as const) {
      await expect(matcha.call(reader, name as string, input), name).rejects.toThrow(/only read/);
    }
    const writes = Object.values(operations).filter(({ kind }) => kind === 'write');
    expect(writes).toHaveLength(14);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('lets nobody copy and paste, because that could move a secret to another site', async () => {
    const { matcha, browsers } = setup();
    const press = (key: string) => matcha.call(agent, 'press', { tab: 't1', key });
    for (const key of ['Control+V', 'Meta+c', 'ControlOrMeta+X', 'Shift+Insert', 'Copy', 'Paste']) {
      await expect(press(key)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    expect(browsers).toHaveLength(0);
    for (const key of ['Enter', 'Shift+Tab', 'j', '+']) await press(key);
  });

  it('refuses unknown commands and bad input', async () => {
    const { matcha } = setup();
    for (const name of ['toString', 'constructor', '__proto__']) {
      await expect(matcha.call(agent, name, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await expect(matcha.call(agent, 'look' as string, {})).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
  });
});

describe('browsers', () => {
  it('start by themselves, once, with nothing to set up first', async () => {
    const { matcha, start, released } = setup();
    const open = () => matcha.call(agent, 'open', { url: 'https://example.com' });
    await Promise.all([open(), open(), open()]);
    expect(start).toHaveBeenCalledTimes(1);
    await matcha.call(agent, 'env.close', {});
    expect(released).toHaveBeenCalledTimes(1);
    await matcha.call(agent, 'env.close', {});
    await open();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('are only made up for the main environment, so a typo is noticed', async () => {
    const { matcha } = setup();
    await expect(matcha.call(owner, 'look', { env: 'wrok', tab: 't1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      next: 'env new wrok',
    });
  });

  it('free the lock when they fail to start, and can be tried again', async () => {
    const { matcha, start, released } = setup();
    start.mockRejectedValueOnce(new Error('no browser'));
    await expect(matcha.call(agent, 'look', { tab: 't1' })).rejects.toMatchObject({
      code: 'INTERNAL',
      message: 'Something went wrong inside Matcha.',
    });
    expect(released).toHaveBeenCalledTimes(1);
    await matcha.call(agent, 'look', { tab: 't1' });
  });

  it('are started again after a crash', async () => {
    const { matcha, browsers, start, released } = setup();
    await matcha.call(agent, 'look', { tab: 't1' });
    await browsers[0]?.stop();
    await vi.waitFor(() => expect(released).toHaveBeenCalled());
    await matcha.call(agent, 'look', { tab: 't1' });
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('rest when nobody uses them, but not while a person is needed', async () => {
    const { matcha, browsers } = setup([], { idleMs: 30 });
    await matcha.call(agent, 'look', { tab: 't1' });
    await vi.waitFor(() => expect(browsers[0]?.stop).toHaveBeenCalled());
    expect((await matcha.call(agent, 'status', {})).environments[0]).toMatchObject({ open: false });

    await matcha.call(agent, 'ask', { kind: 'help', about: 'A code', tab: 't1' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(browsers[1]?.stop).not.toHaveBeenCalled();
    await matcha.stop();
  });
});

describe('answers stay short', () => {
  it('cuts long pages and says how much is left', async () => {
    const { matcha } = setup();
    const { page, left_out } = await matcha.call(agent, 'look', { tab: 't1', max: 500 });
    expect(page.length).toBeLessThanOrEqual(500);
    expect(left_out).toBeGreaterThan(1000);
    const found = await matcha.call(agent, 'look', { tab: 't1', find: 'line 42' });
    expect(found.page.split('\n')).toHaveLength(3);
    expect(found.left_out).toBe(0);
  });

  it('shows the start of a page right away, when one is opened or a click leads to one', async () => {
    const { matcha, browsers } = setup();
    const opened = await matcha.call(agent, 'open', { url: 'https://www.example.com' });
    expect(opened.page).toMatch(/^link "Line 0" \[e0\]\n/);
    expect(opened.page.length).toBeLessThanOrEqual(4000);
    expect(opened.left_out).toBeGreaterThan(0);

    const click = () => matcha.call(agent, 'click', { tab: 't1', ref: 'e1' });
    const same = await click();
    expect(same).toMatchObject({ added: ['new'], left_out: 0 });
    expect(same).not.toHaveProperty('page');
    const [browser] = browsers;
    const next = await browser?.look();
    if (next) browser?.act.mockResolvedValueOnce({ added: [], gone: [], ...next });
    expect(await click()).toMatchObject({ page: opened.page, left_out: opened.left_out });
  });

  it('shows data requests, unless asked for all', async () => {
    const { matcha } = setup();
    const { requests } = await matcha.call(agent, 'network', { tab: 't1' });
    expect(requests.map(({ type }) => type)).toEqual(['fetch', 'document']);
    const all = await matcha.call(agent, 'network', { tab: 't1', all: true, find: 'IMAGE' });
    expect(all.requests).toMatchObject([{ request: 'r1' }]);
    const one = await matcha.call(agent, 'network', { tab: 't1', request: 'r0', max: 200 });
    expect(one).toMatchObject({ body: 'x'.repeat(200), left_out: 800 });
  });
});

describe('secrets', () => {
  it('makes a strong password, and says everything about it but the value', async () => {
    const { matcha, secrets } = setup();
    const wanted = { name: 'github', site: ['github.com'], username: 'sam' };
    expect(await matcha.call(agent, 'secret.new', wanted)).toEqual({
      name: 'github',
      kind: 'login',
      sites: ['github.com'],
      username: 'sam',
      has: ['password'],
    });
    expect(secrets[0]?.value).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[-_!]).{24}$/);
    expect(JSON.stringify(await matcha.call(agent, 'secrets', {}))).not.toContain(
      secrets[0]?.value,
    );
    await expect(matcha.call(agent, 'secret.new', wanted)).rejects.toMatchObject({
      code: 'NEEDS_PERSON',
    });
    const wide = { name: 'wide', site: ['co.uk'] };
    await expect(matcha.call(agent, 'secret.new', wide)).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
  });
});

describe('sharing secrets', () => {
  const github = { name: 'github', site: ['github.com'] };

  it('shows what is elsewhere, and brings it in', async () => {
    const { matcha } = setup();
    await matcha.call(owner, 'secret.new', { ...github, env: 'home' });
    const before = await matcha.call(owner, 'secrets', { env: 'work' });
    expect(before).toEqual({
      secrets: [],
      elsewhere: [{ name: 'github', sites: ['github.com'] }],
      only_me: 'none',
    });
    // A key for one environment hears nothing about the others, and can't reach into them.
    expect(await matcha.call(agent, 'secrets', { env: 'work' })).toEqual({
      secrets: [],
      elsewhere: [],
      only_me: 'none',
    });
    const share = { name: 'github', env: 'work' };
    await expect(matcha.call(agent, 'secret.share', share)).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect(await matcha.call(owner, 'secret.share', share)).toMatchObject({ name: 'github' });
    const after = await matcha.call(owner, 'secrets', { env: 'work' });
    expect(after).toMatchObject({ secrets: [{ name: 'github' }], elsewhere: [] });
    expect(JSON.stringify(after)).not.toContain('home');
  });

  it('does not let a name from another environment be used by mistake', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(owner, 'secret.new', { ...github, env: 'home' });
    for (const [name, input] of [
      ['ask', { kind: 'secret', about: 'x', ...github }],
      ['click', { tab: 't1', ref: 'e1', passkey: 'github' }],
    ] as const) {
      await expect(matcha.call(agent, name as string, { ...input, env: 'work' })).rejects.toThrow(
        /not shared with work/,
      );
    }
    expect(browsers).toHaveLength(0);
  });

  it('says how to bring a secret in, but only to whoever may do that', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(owner, 'secret.new', { ...github, env: 'home' });
    const header = ['Authorization: Bearer [secret: github]'];
    for (const [name, input] of [
      ['sign-in', { secret: 'github' }],
      ['fill', { tab: 't1', ref: 'e1', secret: 'github' }],
      ['request', { url: 'https://api.github.com', header }],
    ] as const) {
      const asked = matcha.call(owner, name as string, { ...input, env: 'work' });
      await expect(asked).rejects.toMatchObject({ next: 'secret share github --env work' });
    }
    expect(browsers).toHaveLength(0);
    await matcha.call(agent, 'sign-in', { secret: 'github', env: 'work' });
    expect(browsers[0]?.signIn).toHaveBeenCalledOnce();
  });

  it('says which keys a request used, also in the log', async () => {
    const { matcha, log } = setup();
    const url = 'https://api.example.com/me';
    const header = ['Authorization: Bearer [secret: stripe]', 'X-Again: [secret: stripe]'];
    expect(await matcha.call(owner, 'request', { url, header })).toMatchObject({
      used: ['stripe'],
    });
    expect(log.at(-1)).toMatchObject({ target: 'with stripe api.example.com/me' });
    expect(await matcha.call(owner, 'request', { url })).toMatchObject({ used: [] });
  });

  it('keeps the next command in the same environment', async () => {
    const { matcha, start } = setup();
    start.mockRejectedValue(new MatchaError('INTERNAL', 'No.', { next: 'look t1' }));
    const look = (env: string) => matcha.call(owner, 'look', { env, tab: 't1' });
    await expect(look('work')).rejects.toMatchObject({ next: 'look t1 --env work' });
    await expect(look('main')).rejects.toMatchObject({ next: 'look t1' });
  });

  it('points to "fill" when someone tries to type one', async () => {
    const { matcha } = setup();
    const text = 'Bearer [secret: github]';
    await expect(matcha.call(agent, 'type', { tab: 't1', ref: 'e5', text })).rejects.toMatchObject({
      next: 'fill t1 e5 github',
    });
  });
});

describe('programs', () => {
  it('get a pass for one environment, without starting a browser', async () => {
    const { matcha, admit, browsers, log } = setup();
    const given = await matcha.call(agent, 'exec', { env: 'work', program: 'node' });
    expect(given).toEqual({ pass: 'a pass', certificate: 'PEM' });
    expect(admit).toHaveBeenCalledWith({ tenant: 'local', agent: 'a', env: 'work' });
    expect(browsers).toHaveLength(0);
    expect(log.at(-1)).toMatchObject({ call: 'exec', target: 'node', env: 'work' });
    await expect(
      matcha.call(owner, 'exec', { env: 'wrok', program: 'node' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(admit).toHaveBeenCalledTimes(1);
  });
});

describe('environments', () => {
  const logins = async (matcha: ReturnType<typeof setup>['matcha']) => {
    for (const [name, site] of [
      ['github', 'github.com'],
      ['shop', 'shop.example.com'],
    ] as const) {
      await matcha.call(owner, 'secret.new', { env: 'work', name, site: [site] });
    }
  };
  const names = ({ secrets }: { secrets: { name: string }[] }) => secrets.map(({ name }) => name);

  it('start empty, with the settings and secrets they are given', async () => {
    const { matcha, copy, environments } = setup();
    await logins(matcha);
    const wanted = { env: 'job', secret: ['github'], timezone: 'Europe/London' };
    expect(await matcha.call(owner, 'env.new', wanted)).toEqual({
      ...{ env: 'job', temporary: false, only_me: false, timezone: 'Europe/London', notices: [] },
      sites: [{ site: 'example.com', cookies: 2, storage: true }],
      secrets: [{ name: 'github', kind: 'login', sites: ['github.com'], has: ['password'] }],
    });
    expect(copy).not.toHaveBeenCalled();
    expect(environments.at(-1)?.settings).toEqual({ timezone: 'Europe/London' });
  });

  it('copy another one, or only the part that belongs to a site', async () => {
    const { matcha, copy, environments } = setup();
    await logins(matcha);
    const all = await matcha.call(owner, 'env.new', { env: 'all', from: 'work' });
    expect(names(all)).toEqual(['github', 'shop']);
    expect(all.notices).toEqual(['Not everything.']);
    const wanted: RequestOf<'env.new'> = {
      env: 'some',
      from: 'work',
      site: ['example.com'],
      locale: 'nl-NL',
    };
    const some = await matcha.call(owner, 'env.new', wanted);
    expect(names(some)).toEqual(['shop']);
    expect(copy).toHaveBeenLastCalledWith(
      expect.anything(),
      { tenant: 'local', id: 'some', settings: { locale: 'nl-NL' } },
      ['example.com'],
    );
    expect(environments.map(({ id }) => id)).toEqual(['work', 'home', 'all', 'some']);
  });

  it('are not left half made when something is wrong', async () => {
    const { matcha, copy, environments } = setup();
    copy.mockRejectedValueOnce(new Error('disk full'));
    for (const wrong of [
      { from: 'work' },
      { from: 'wrok' },
      { secret: ['nope'] },
      { site: ['github.com'] },
    ]) {
      await expect(matcha.call(owner, 'env.new', { env: 'new', ...wrong })).rejects.toThrow();
    }
    expect(environments.map(({ id }) => id)).toEqual(['work', 'home']);
  });

  it('that are temporary go when they close, and the secrets made there stay', async () => {
    const { matcha, environments, secrets } = setup();
    const env = 'quick';
    expect(await matcha.call(owner, 'env.new', { env, temporary: true })).toMatchObject({
      temporary: true,
    });
    await matcha.call(owner, 'secret.new', { env, name: 'made-there', site: ['a.example.com'] });
    expect(await matcha.call(owner, 'env.close', { env })).toMatchObject({ temporary: true });
    expect(environments.map(({ id }) => id)).toEqual(['work', 'home']);
    expect(secrets).toMatchObject([{ name: 'made-there', environments: [] }]);
    expect((await matcha.call(owner, 'secrets', {})).elsewhere).toHaveLength(1);
  });

  it('can be thrown away, but never the main one, or one a person is needed in', async () => {
    const { matcha, environments } = setup();
    await expect(matcha.call(owner, 'env.delete', { env: 'main' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(matcha.call(agent, 'env.delete', { env: 'work' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await matcha.call(owner, 'ask', { env: 'work', kind: 'help', about: 'x', tab: 't1' });
    await expect(matcha.call(owner, 'env.delete', { env: 'work' })).rejects.toMatchObject({
      code: 'PERSON_BUSY',
    });
    await matcha.call(owner, 'env.delete', { env: 'home' });
    await expect(matcha.call(owner, 'env.show', { env: 'home' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(environments.map(({ id }) => id)).toEqual(['work']);
  });
});

describe('shortcuts', () => {
  const signedOut: PagesResult = { ok: false, reason: 'signed_out', problem: 'Signed out.' };

  it('sign in again by themselves when the login is there', async () => {
    const { matcha, browsers } = setup([signedOut, rowsOf('Jane')]);
    const login = { env: 'work', name: 'example', site: ['www.example.com'] };
    await matcha.call(agent, 'secret.new', login);
    expect(await matcha.call(agent, 'run', find)).toMatchObject({
      rows: [{ name: 'Jane' }],
      notices: ['Signed in again with example.'],
    });
    expect(browsers[0]?.close).toHaveBeenCalledWith('t1');
  });

  it('do not keep trying a login that is refused', async () => {
    const { matcha, browsers } = setup([signedOut, signedOut]);
    const login = { env: 'work', name: 'example', site: ['www.example.com'] };
    await matcha.call(agent, 'secret.new', login);
    await matcha.call(agent, 'look', { env: 'work', tab: 't1' });
    const [browser] = browsers;
    const refused = { ...(await browser?.signIn()), signed_in: false } as never;
    browser?.signIn.mockClear().mockResolvedValue(refused);
    for (let turn = 0; turn < 2; turn++) {
      await expect(matcha.call(agent, 'run', find)).rejects.toMatchObject({
        code: 'LOGIN_EXPIRED',
        next: 'sign-in example --env work',
      });
    }
    expect(browser?.signIn).toHaveBeenCalledTimes(1);
  });

  const brokenWay: PagesResult = { ok: false, reason: 'broken', problem: 'changed' };

  it('falls back to the next way, and says so', async () => {
    const { matcha } = setup([brokenWay, { ...rowsOf('Jane'), more: true, notices: ['Page 2'] }]);
    expect(await matcha.call(agent, 'run', find)).toEqual({
      rows: [{ name: 'Jane' }],
      more: true,
      notices: ['Page 2'],
      used: 'page',
      tried: [{ way: 'request', problem: 'changed' }],
    });
  });

  it('gives up honestly when every way is broken, and says what to do instead', async () => {
    const { matcha } = setup([brokenWay, brokenWay]);
    await expect(matcha.call(agent, 'run', find)).rejects.toMatchObject({
      code: 'SITE_CHANGED',
      next: 'open https://www.example.com --env work',
    });
  });

  it('blames the input, not the site, when nothing says it', async () => {
    const missing: PagesResult = { ok: false, reason: 'not_found', problem: 'Nothing says "tee".' };
    const { matcha } = setup([brokenWay, missing]);
    await expect(matcha.call(agent, 'run', find)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stops at once when signed out, instead of trying other ways', async () => {
    const { matcha, browsers } = setup([{ ok: false, reason: 'signed_out', problem: 'sign in' }]);
    await expect(matcha.call(agent, 'run', find)).rejects.toMatchObject({ code: 'LOGIN_EXPIRED' });
    expect(browsers[0]?.tryWay).toHaveBeenCalledTimes(1);
  });

  it('never runs a shortcut that changes things', async () => {
    const { matcha, start } = setup();
    const buy = { ...find, name: 'buy', inputs: {} };
    await expect(matcha.call(agent, 'run', buy)).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
    expect(start).not.toHaveBeenCalled();
  });

  it('gives back a whole sheet that can be saved again', async () => {
    const { matcha } = setup();
    const { sheet } = await matcha.call(agent, 'shortcuts', { site: find.site, sheet: true });
    expect(await matcha.call(agent, 'shortcuts.save', { sheet: sheet ?? '' })).toMatchObject({
      site: 'www.example.com',
      shortcuts: [{ name: 'find', inputs: { q: { about: 'Words' } } }, { name: 'buy' }],
    });
    await expect(matcha.call(agent, 'shortcuts.save', { sheet: 'a: [' })).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
  });
});

it('logs what happened and why, but never what was typed or searched', async () => {
  const { matcha, log } = setup();
  const why = 'Signing up';
  await matcha.call(agent, 'type', { tab: 't1', ref: 'e1', text: 'private words', why });
  await matcha.call(agent, 'run', { ...find, inputs: { q: 'private person' } });
  await matcha.call(agent, 'open', { url: 'https://a.test/tea/kX7pQ2mN9rT4vW8zB3cD?private=1' });
  await matcha.call(agent, 'go', { tab: 't1', url: '//b.test/coffee' });
  await matcha.call(agent, 'go', { tab: 't1', url: '/coffee?private=1' });
  await matcha.call(agent, 'nope' as string, { q: 'private' }).catch(() => {});
  expect(
    log.map((event) => [event.call, event.env, event.target, event.why, event.result]),
  ).toEqual([
    ['type', 'main', 't1 e1 button "Buy"', why, 'ok'],
    ['run', 'work', 'www.example.com find', undefined, 'ok'],
    ['open', 'main', 'a.test/tea/[hidden: 20 letters]', undefined, 'ok'],
    ['go', 'main', 't1 b.test/coffee', undefined, 'ok'],
    ['go', 'main', 't1 /coffee', undefined, 'ok'],
    ['unknown', undefined, undefined, undefined, 'NOT_FOUND'],
  ]);
  expect(JSON.stringify(log)).not.toContain('private');
  const work = await matcha.call(agent, 'log', { env: 'work' });
  expect(work.events.map(({ call }) => call)).toEqual(['run']);
  const { events, more } = await matcha.call(agent, 'log', { count: 2 });
  expect(events.map(({ call }) => call)).toEqual(['go', 'log']);
  expect(more).toBe(true);
});
