import type { RequestOf } from '@matcha/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunnerHost } from '../src/index.ts';
import { agent, owner, theirPassword as password, setup } from './setup.ts';

afterEach(() => {
  vi.useRealTimers();
});

const askFor = async (request: RequestOf<'ask'>) => {
  const made = setup();
  const { ask, link } = await made.matcha.call(agent, 'ask', request);
  const token = link.split('/').at(-1) ?? '';
  return { ...made, ask, token, person: made.matcha.person };
};
const help = { kind: 'help', live: true, about: 'Type the text code', tab: 't1' } as const;

describe('asking a person', () => {
  it('waits for the answer, and passes on what they wrote', async () => {
    const { matcha, ask, token, person } = await askFor({ kind: 'yes', about: 'Buy it for $20?' });
    expect(await matcha.call(agent, 'answer', { ask, seconds: 0 })).toMatchObject({
      state: 'waiting',
    });
    const { pass } = await person.enter('local', password);
    expect(await person.see(token, pass)).toMatchObject({ about: 'Buy it for $20?', tabs: [] });
    const answer = matcha.call(agent, 'answer', { ask, seconds: 60 });
    await person.finish(token, pass, 'no', ' Too much ');
    expect(await answer).toMatchObject({ state: 'no', note: 'Too much' });
    await expect(person.see(token, pass)).rejects.toThrow(/finished/);
    expect((await matcha.call(agent, 'status', {})).asks).toEqual([]);
  });

  it('puts a secret in the vault without telling the agent', async () => {
    const { matcha, ask, token, person, secrets, log } = await askFor({
      kind: 'secret',
      about: 'Your GitHub login',
      name: 'github',
      site: ['github.com'],
    });
    const { pass } = await person.enter('local', password);
    const seed = 'jbsw y3dp ehpk 3pxp';
    await expect(person.giveSecret(token, pass, { username: 'sam' })).rejects.toThrow(/at least/);
    await person.giveSecret(token, pass, {
      ...{ value: 'their own password', username: 'sam', code: seed },
    });
    const answer = await matcha.call(agent, 'answer', { ask });
    expect(answer).toMatchObject({
      state: 'done',
      secret: {
        ...{ name: 'github', username: 'sam', sites: ['github.com'] },
        has: ['password', 'code'],
      },
    });
    expect(secrets).toMatchObject([
      { environments: ['main'], name: 'github', username: 'sam', value: 'their own password' },
    ]);
    const all = JSON.stringify([answer, log, await matcha.call(agent, 'secrets', {})]);
    expect(all).not.toMatch(/their own password|jbsw/i);
  });

  it('knows a key for an API from a login', async () => {
    const { matcha, secrets } = setup();
    const { person } = matcha;
    const give = async (more: object) => {
      const wanted = { kind: 'secret', about: 'x', name: 'stripe', site: ['stripe.com'], ...more };
      const { link } = await matcha.call(agent, 'ask', wanted as RequestOf<'ask'>);
      const token = link.split('/').at(-1) ?? '';
      const { pass } = await person.enter('local', password);
      await person.giveSecret(token, pass, { value: `value ${Object.keys(more)}` });
    };
    await give({});
    expect(secrets[0]).toMatchObject({ kind: 'login' });
    await give({ as: 'key' });
    expect(secrets).toMatchObject([{ kind: 'api_key', value: 'value as' }]);
    await give({});
    expect(secrets).toMatchObject([{ kind: 'api_key', value: 'value ' }]);
  });

  it('shows someone their own secret, and lets them delete it', async () => {
    const { matcha, secrets, log } = setup();
    const { person } = matcha;
    await matcha.call(agent, 'secret.new', { name: 'shop', site: ['a.example.com'] });
    const ask = async (request: RequestOf<'ask'>) => {
      const { link, ...rest } = await matcha.call(agent, 'ask', request);
      const token = link.split('/').at(-1) ?? '';
      return { ...rest, token, ...(await person.enter('local', password)) };
    };
    const show = await ask({ kind: 'show', about: 'Your new login', name: 'shop' });
    const shown = await person.showSecret(show.token, show.pass);
    expect(shown).toMatchObject({ value: secrets[0]?.value, passkeys: 0 });
    expect(log.map(({ call }) => call)).toContain('saw a secret');
    expect(JSON.stringify(log)).not.toContain(shown.value);

    // Only this kind of link shows anything.
    const other = await ask({ kind: 'yes', about: 'Buy it?' });
    await expect(person.showSecret(other.token, other.pass)).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await person.deleteSecret(show.token, show.pass);
    expect(secrets).toEqual([]);
    expect(await matcha.call(agent, 'answer', { ask: show.ask })).toMatchObject({
      note: 'I deleted it.',
    });
    await expect(ask({ kind: 'show', about: 'x', name: 'shop' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('lets a secret be used on one more site, only after a yes', async () => {
    const { matcha, secrets } = setup();
    const { person } = matcha;
    await matcha.call(agent, 'secret.new', { name: 'key', site: ['a.example.com'] });
    for (const [answer, sites] of [
      ['no', ['a.example.com']],
      ['done', ['a.example.com', 'api.example.net']],
    ] as const) {
      const more = { name: 'key', site: ['api.example.net'] };
      const { link } = await matcha.call(agent, 'ask', { kind: 'yes', about: 'x', ...more });
      const token = link.split('/').at(-1) ?? '';
      const { pass } = await person.enter('local', password);
      expect(await person.see(token, pass)).toMatchObject({ secret: { sites: more.site } });
      await person.finish(token, pass, answer);
      expect(secrets[0]?.sites).toEqual(sites);
    }
  });

  it('tells the person when a name is taken by a login for another site', async () => {
    const { matcha } = setup();
    const { person } = matcha;
    await matcha.call(agent, 'secret.new', { name: 'shop', site: ['shop.test'] });
    const { pass } = await person.enter('local', password);
    for (const [site, instead_of] of [
      ['evil.test', ['shop.test']],
      ['pay.shop.test', undefined],
    ] as const) {
      const wanted = { kind: 'secret', about: 'The setup key', name: 'shop', site: [site] };
      const { link } = await matcha.call(agent, 'ask', wanted as RequestOf<'ask'>);
      const seen = await person.see(link.split('/').at(-1) ?? '', pass);
      expect(seen.instead_of).toEqual(instead_of);
      expect(seen.items).toEqual([]);
    }
  });

  it('needs to know which tab, and which secret', async () => {
    const { matcha } = setup();
    for (const request of [
      { kind: 'help', live: true, about: 'x' },
      { kind: 'secret', about: 'x' },
      { kind: 'secret', about: 'x', name: 'a', site: ['co.uk'] },
      { kind: 'secret', about: 'x', name: 'a', site: ['https://co.uk/login'] },
      { kind: 'secret', about: 'x', name: 'a' },
      { kind: 'show', about: 'x' },
    ] as const) {
      await expect(matcha.call(agent, 'ask', request)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    await expect(matcha.call(agent, 'ask', { ...help, tab: 't9' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it("does not show one agent another's asks", async () => {
    const { matcha, ask } = await askFor(help);
    const other = { ...agent, environments: ['work'] };
    await expect(matcha.call(other, 'answer', { ask })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect((await matcha.call(other, 'status', {})).asks).toEqual([]);
    const stranger = { ...agent, tenant: 'someone-else' };
    await expect(matcha.call(stranger, 'answer', { ask })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('while a person helps', () => {
  it('they go first: the agent can look at their tab, but not touch it', async () => {
    vi.useFakeTimers();
    const { matcha, ask, token, person, browsers } = await askFor(help);
    const click = () => matcha.call(agent, 'click', { tab: 't1', ref: 'e1' });
    await click();
    const { pass } = await person.enter('local', password);
    await person.picture(token, pass, 't1');
    await expect(click()).rejects.toMatchObject({ code: 'PERSON_BUSY', next: `answer ${ask}` });
    await expect(
      matcha.call(agent, 'go', { tab: 't1', url: 'https://a.test' }),
    ).rejects.toMatchObject({ code: 'PERSON_BUSY' });
    await matcha.call(agent, 'look', { tab: 't1' });
    await matcha.call(agent, 'click', { tab: 't2', ref: 'e1' });
    await person.hand(token, pass, 't1', { do: 'text', text: '123456' });
    expect(browsers[0]?.hand).toHaveBeenCalledWith('t1', { do: 'text', text: '123456' });

    // They walked away without saying anything.
    vi.advanceTimersByTime(31_000);
    await click();
    expect(await matcha.call(agent, 'answer', { ask, seconds: 0 })).toMatchObject({
      state: 'waiting',
    });
    await person.finish(token, pass, 'done');
    await click();
  });
});

describe('the link alone is not enough', () => {
  it('needs the code, because the agent has the link too', async () => {
    const { token, person } = await askFor(help);
    for (const work of [
      () => person.see(token, ''),
      () => person.picture(token, 'guess', 't1'),
      () => person.hand(token, 'guess', 't1', { do: 'key', key: 'Enter' }),
      () => person.finish(token, 'guess', 'done'),
      () => person.giveSecret(token, 'guess', { value: 'a new value' }),
    ]) {
      await expect(work()).rejects.toThrow('Give your password first.');
    }
    await expect(person.see('nope', '')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stops guessing after five tries, even all at once', async () => {
    vi.useFakeTimers();
    const { person } = await askFor(help);
    await person.enter('local', password);
    const guesses = Array.from({ length: 50 }, (_, index) =>
      person.enter('local', `guess ${index}`),
    );
    const problems = await Promise.all(guesses.map((guess) => guess.catch(String)));
    expect(problems.filter((problem) => /not the password/.test(String(problem)))).toHaveLength(5);
    await expect(person.enter('local', password)).rejects.toThrow(/Too many/);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await person.enter('local', password);
  });

  it('shows a tab only when asked for help, and only to its own person', async () => {
    const { matcha, person } = await askFor(help);
    const { link } = await matcha.call(agent, 'ask', { kind: 'yes', about: 'Is that right?' });
    const yes = link.split('/').at(-1) ?? '';
    const { pass: stranger } = await person.enter('someone-else', password);
    await expect(person.see(yes, stranger)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    const { pass: other } = await person.enter('local', password);
    await expect(person.picture(yes, other, 't1')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(person.hand(yes, other, 't1', { do: 'key', key: 'Enter' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });
});

describe('their vault', () => {
  const bank = {
    ...{ name: 'my-bank', kind: 'login' as const, sites: ['bank.test'], username: 'sam' },
    ...{ value: 'only for me', only_me: true, environments: [] as string[] },
  };
  const inside = async () => {
    const made = setup();
    const { person } = made.matcha;
    const { pass } = await person.enter('local', password);
    return { ...made, person, pass };
  };

  it('is not for whoever comes first', async () => {
    const { matcha, forgetPassword } = setup();
    const { person } = matcha;
    forgetPassword();
    const wanted: RequestOf<'ask'> = { kind: 'yes', about: 'Buy it?' };
    // No link, an old link, and an agent on another machine.
    for (const work of [
      () => person.enter('local', password),
      () => person.enter('local', password, 'a guess'),
      () => matcha.call(owner, 'vault', {}),
      () => matcha.call(owner, 'ask', wanted),
    ]) {
      await expect(work()).rejects.toMatchObject({ code: 'NEEDS_PERSON' });
    }
    expect(await person.hello('local')).toEqual({ known: false });

    const local = { ...owner, is_local: true };
    const { link } = await matcha.call(local, 'ask', wanted);
    const first = link.split('#first=')[1] ?? '';
    expect(await matcha.call(local, 'vault', {})).toEqual({
      link: `https://matcha.test/vault#first=${first}`,
    });
    await expect(person.enter('local', 'tea', first)).rejects.toThrow(/Too short/);
    // Someone who only makes trouble can't keep the recovery code from its person.
    for (let time = 0; time < 7; time++) {
      const guess = person.setPassword('local', { password: `guess ${time}` }, 'another one');
      await expect(guess).rejects.toBeDefined();
    }
    expect(await person.enter('local', password, first)).toMatchObject({ recovery: 'THE-PAPER' });
    expect((await matcha.call(owner, 'vault', {})).link).toBe('https://matcha.test/vault');
    await expect(person.enter('local', 'another one', first)).rejects.toThrow(/Too many/);
  });

  it('lets them back in with the recovery code', async () => {
    const { person, pass } = await inside();
    expect(await person.enter('local', password)).not.toHaveProperty('recovery');
    await expect(person.setPassword('local', { recovery: 'NO' }, 'another one')).rejects.toThrow(
      /not the recovery code/,
    );
    await person.setPassword('local', { recovery: 'THE-PAPER' }, 'another one');
    // Everyone who was in has to give the new one.
    await expect(person.items(pass)).rejects.toMatchObject({ code: 'LOCKED' });
    await expect(person.enter('local', password)).rejects.toThrow(/not the password/);
    await person.enter('local', 'another one');
    expect(await person.renew('local', 'another one')).toEqual({ recovery: 'ANOTHER-PAPER' });
  });

  it('gives all of it as a file, only for their password, and never to the log', async () => {
    const { matcha, secrets, log } = setup();
    const { person } = matcha;
    const login = { kind: 'login' as const, sites: ['github.com'], environments: ['main'] };
    secrets.push(
      { ...login, id: 'a', name: 'github', username: 'sam', value: 'for agents', only_me: false },
      { ...login, id: 'b', name: 'my-bank', value: 'only for me', only_me: true },
    );
    const { pass } = await person.enter('local', password);
    await expect(person.exportLogins('made up', password)).rejects.toMatchObject({
      code: 'LOCKED',
    });
    await expect(person.exportLogins(pass, 'a guess')).rejects.toThrow(/not the password/);
    const { text, count } = await person.exportLogins(pass, password);
    expect(count).toBe(2);
    expect(text).toContain('github,https://github.com/,sam,for agents,');
    expect(text).toContain('my-bank,https://github.com/,,only for me,');
    expect(log.at(-1)).toMatchObject({ call: 'exported secrets', target: '2' });
    expect(JSON.stringify(log)).not.toMatch(/my-bank|only for me|for agents/);

    // Only one project of it. A file with nothing in it would look like it worked.
    await person.save(pass, {
      ...login,
      id: 'a',
      name: 'github',
      only_me: false,
      tags: ['Client A'],
    });
    expect(await person.exportLogins(pass, password, ['client-a'])).toMatchObject({ count: 1 });
    await expect(person.exportLogins(pass, password, ['tea'])).rejects.toThrow(/nothing here/);

    for (let guess = 0; guess < 5; guess++) {
      await expect(person.exportLogins(pass, `guess ${guess}`)).rejects.toThrow(/not the password/);
    }
    await expect(person.exportLogins(pass, password)).rejects.toThrow(/Too many/);
  });

  it('is theirs to fill, look into and empty, and the log does not say what is only for them', async () => {
    const { matcha, person, pass, log } = await inside();
    await person.save(pass, { ...bank, environments: ['main'] });
    const shop = { ...bank, name: 'shop', sites: ['shop.test'], only_me: false };
    await person.save(pass, { ...shop, environments: ['main'], code: 'jbsw y3dp ehpk 3pxp' });
    const { items, environments, open } = await person.items(pass);
    expect(open).toBe(false);
    expect(environments).toContainEqual({ env: 'main', only_me: false });
    // Only-me secrets don't work where everything is always open.
    expect(items).toMatchObject([
      { name: 'my-bank', only_me: true, environments: [] },
      { name: 'shop', only_me: false, environments: ['main'] },
    ]);
    expect(JSON.stringify(items)).not.toContain('only for me');
    const [first, second] = items;
    expect(await person.item(pass, first?.id ?? '')).toMatchObject({ value: 'only for me' });
    expect((await person.item(pass, second?.id ?? '')).code).toMatch(/^\d{6}$/);
    const same = { ...shop, id: second?.id, environments: ['main'] };
    await person.save(pass, same);
    expect((await person.item(pass, second?.id ?? '')).code).toMatch(/^\d{6}$/);
    await person.save(pass, { ...same, no_code: true });
    expect((await person.item(pass, second?.id ?? '')).code).toBeUndefined();
    await person.remove(pass, first?.id ?? '');
    expect((await person.items(pass)).items).toHaveLength(1);

    const said = log.map(({ call, target }) => `${call} ${target ?? ''}`.trim());
    expect(said).toContain('saw a secret shop');
    expect(said).toContain('deleted a secret (only me)');
    expect(JSON.stringify(log)).not.toMatch(/my-bank|only for me/);
    expect((await matcha.call(agent, 'secrets', {})).secrets).toMatchObject([{ name: 'shop' }]);
  });

  it('asks for the password again when they were away', async () => {
    vi.useFakeTimers();
    const { person, pass } = await inside();
    vi.advanceTimersByTime(14 * 60_000);
    await person.items(pass);
    vi.advanceTimersByTime(14 * 60_000);
    await person.items(pass);
    vi.advanceTimersByTime(16 * 60_000);
    await expect(person.items(pass)).rejects.toMatchObject({ code: 'LOCKED' });
  });
});

describe('only-me environments', () => {
  const start = async () => {
    const made = setup([], { idleMs: 60_000 });
    const { matcha } = made;
    await matcha.call(owner, 'env.new', { env: 'bank', only_me: true });
    const { person } = matcha;
    const { pass } = await person.enter('local', password);
    for (const [name, site] of [
      ['my-bank', 'bank.test'],
      ['my-mail', 'mail.test'],
    ] as const) {
      await person.save(pass, {
        ...{ name, kind: 'login' as const, sites: [site], value: `the ${name} password` },
        ...{ only_me: true, environments: [] },
      });
    }
    /** The person opens the link, and picks what may be used. */
    const unlock = async (...names: string[]) => {
      const { link } = await matcha.call(owner, 'ask', { kind: 'unlock', about: 'x', env: 'bank' });
      const token = link.split('/').at(-1) ?? '';
      const { items } = await person.see(token, pass);
      expect(items.map(({ name }) => name)).toEqual(['my-bank', 'my-mail']);
      const ids = items.filter(({ name }) => names.includes(name)).map(({ id }) => id);
      await person.unlock(token, pass, ids);
    };
    const names = async (env: string) =>
      (await matcha.call(owner, 'secrets', { env })).secrets.map(({ name }) => name);
    return { ...made, person, pass, unlock, names };
  };

  it('wait for their person, and then may use what that person picked', async () => {
    const { matcha, unlock, names, browsers } = await start();
    for (const [name, input] of [
      ['open', { url: 'https://bank.test' }],
      ['secrets', {}],
      ['sign-in', { secret: 'my-bank' }],
      ['exec', { program: 'node pay.js' }],
      ['secret.new', { name: 'new', site: ['a.test'] }],
      ['ask', { kind: 'secret', about: 'x', name: 'new', site: ['a.test'] }],
    ] as const) {
      const call = matcha.call(owner, name as string, { ...input, env: 'bank' });
      await expect(call, name).rejects.toMatchObject({
        code: 'LOCKED',
        next: 'ask unlock "<what you need it for>" --env bank',
      });
    }
    await matcha.call(owner, 'ask', { kind: 'yes', about: 'Go on?', env: 'bank' });
    expect(browsers).toHaveLength(0);
    expect(await matcha.call(owner, 'secrets', {})).toMatchObject({ only_me: 'elsewhere' });

    await unlock('my-bank');
    expect(await names('bank')).toEqual(['my-bank']);
    expect(await names('main')).toEqual([]);
    // Sharing with one that waits for a person is a rare wish, so it is not suggested.
    await matcha.call(owner, 'secret.new', { name: 'news', site: ['news.test'] });
    expect(await matcha.call(owner, 'secrets', { env: 'bank' })).toMatchObject({
      ...{ only_me: 'here', elsewhere: [] },
    });
    await matcha.call(owner, 'sign-in', { env: 'bank', secret: 'my-bank' });
    expect(await matcha.call(owner, 'status', {})).toMatchObject({
      environments: expect.arrayContaining([
        expect.objectContaining({ env: 'bank', only_me: true, open: true }),
      ]),
    });
  });

  it('are the only place for only-me secrets, and agents cannot hand those out', async () => {
    const { matcha, unlock } = await start();
    await expect(matcha.call(owner, 'ask', { kind: 'unlock', about: 'x' })).rejects.toMatchObject({
      code: 'BAD_INPUT',
      next: 'env new private --only-me',
    });
    await expect(
      matcha.call(owner, 'env.new', { env: 'main', only_me: true }),
    ).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await unlock('my-bank');
    const away = { code: 'NOT_ALLOWED', next: 'env new private --only-me' };
    const share = (env: string, name: string) => matcha.call(owner, 'secret.share', { env, name });
    await expect(share('main', 'my-bank')).rejects.toMatchObject(away);
    await expect(
      matcha.call(owner, 'env.new', { env: 'job', secret: ['my-bank'] }),
    ).rejects.toMatchObject(away);
    await expect(share('bank', 'my-mail')).rejects.toMatchObject({
      ...{ code: 'NOT_ALLOWED', next: 'ask unlock "<what you need my-mail for>" --env bank' },
    });
    // A copy of its browser is signed in to the bank too.
    await expect(
      matcha.call(owner, 'env.new', { env: 'copy', from: 'bank' }),
    ).rejects.toMatchObject({ next: 'env new copy --from bank --only-me' });
    const copy = await matcha.call(owner, 'env.new', { env: 'copy', from: 'bank', only_me: true });
    expect(copy).toMatchObject({ only_me: true, secrets: [] });
  });

  it('lock when the last one closes, after a quiet time, or when the person says so', async () => {
    vi.useFakeTimers();
    const { matcha, unlock, names, browsers, person, pass } = await start();
    const open = () => matcha.call(owner, 'open', { env: 'bank', url: 'https://bank.test' });
    const isLocked = () => expect(open()).rejects.toMatchObject({ code: 'LOCKED' });

    await unlock('my-bank');
    await open();
    expect(await matcha.call(owner, 'env.close', { env: 'bank' })).toMatchObject({ locked: true });
    await isLocked();

    await unlock('my-bank');
    await open();
    await vi.advanceTimersByTimeAsync(50_000);
    await names('bank');
    await vi.advanceTimersByTimeAsync(50_000);
    await names('bank');
    await vi.advanceTimersByTimeAsync(61_000);
    await isLocked();
    expect(browsers.at(-1)?.stop).toHaveBeenCalled();

    // Also when nobody did anything with it.
    await unlock('my-bank');
    await vi.advanceTimersByTimeAsync(61_000);
    await isLocked();

    const { pass: again } = await person.enter('local', password);
    await expect(person.items(pass)).resolves.toBeDefined();
    await unlock('my-bank');
    await open();
    await person.lock(again);
    expect(browsers.at(-1)?.stop).toHaveBeenCalled();
    await isLocked();
    await expect(person.items(pass)).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('open for one job, and not for an earlier one too', async () => {
    const { matcha, unlock, names, person, pass, vault } = await start();
    const unlockTrip = async () => {
      const asked = { kind: 'unlock', about: 'Book it', env: 'trip' } as const;
      const { link } = await matcha.call(owner, 'ask', asked as RequestOf<'ask'>);
      await person.unlock(link?.split('/').at(-1) ?? '', pass, []);
    };
    const isLocked = async (env: string) => {
      await expect(names(env)).rejects.toMatchObject({ code: 'LOCKED' });
      const program = { tenant: 'local', agent: 'a', env };
      await expect(matcha.secretsFor(program)).rejects.toMatchObject({ code: 'LOCKED' });
    };
    await matcha.call(owner, 'env.new', { env: 'trip', only_me: true });
    await unlock('my-bank');
    expect(await names('bank')).toEqual(['my-bank']);
    await isLocked('trip');

    // Closed, locked, or locked by something else: the next yes is only for what it is about.
    for (const end of [
      () => matcha.call(owner, 'env.close', { env: 'bank' }),
      () => vault.lock('local'),
    ]) {
      await end();
      await unlockTrip();
      expect(await names('trip')).toEqual([]);
      await isLocked('bank');
      await unlock('my-bank');
      expect(await names('trip')).toEqual([]);
    }
  });

  it('are never for an ordinary environment that takes over the name', async () => {
    const { matcha, unlock, names, vault, secrets, person, pass } = await start();
    await unlock('my-bank');
    // Thrown away while the vault is locked, so the secret still lists it.
    await vault.lock('local');
    await matcha.call(owner, 'env.delete', { env: 'bank' });
    await matcha.call(owner, 'env.new', { env: 'bank' });
    expect(secrets.find(({ name }) => name === 'my-bank')?.environments).toEqual(['bank']);

    await matcha.call(owner, 'env.new', { env: 'trip', only_me: true });
    const asked = { kind: 'unlock', about: 'x', env: 'trip' } as const;
    const { link } = await matcha.call(owner, 'ask', asked as RequestOf<'ask'>);
    await person.unlock(link.split('/').at(-1) ?? '', pass, []);
    expect(await vault.onlyMe('local')).toBe('open');
    expect(await names('bank')).toEqual([]);
    expect(await matcha.secretsFor({ tenant: 'local', agent: 'a', env: 'bank' })).toEqual([]);
    for (const [name, input] of [
      ['fill', { tab: 't1', ref: 'e1', secret: 'my-bank' }],
      ['secret.share', { name: 'my-bank' }],
      ['ask', { kind: 'show', about: 'x', name: 'my-bank' }],
    ] as const) {
      const call = matcha.call(owner, name as string, { ...input, env: 'bank' });
      await expect(call, name).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    }
  });

  it('are locked again when their browser crashes', async () => {
    const { matcha, unlock, names, browsers } = await start();
    await unlock('my-bank');
    await matcha.call(owner, 'open', { env: 'bank', url: 'https://bank.test' });
    await browsers.at(-1)?.stop();
    await expect.poll(() => names('bank').catch(({ code }) => code)).toBe('LOCKED');
  });

  it('say nothing at all while their browser is stopping', async () => {
    const { unlock, matcha, start: started, vault } = await start();
    await unlock('my-bank');
    await matcha.call(owner, 'open', { env: 'bank', url: 'https://bank.test' });
    const [[{ toHide }]] = started.mock.calls as unknown as [[Parameters<RunnerHost['start']>[0]]];
    expect((await toHide()).map(({ name }) => name)).toContain('my-mail');
    // Someone made a new recovery code, for example. What was known to hide is not known now.
    await vault.lock('local');
    await expect(toHide()).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('can be refused, or thrown away while they are locked', async () => {
    const { matcha, person, pass } = await start();
    const { link, ask } = await matcha.call(owner, 'ask', {
      ...{ kind: 'unlock', about: 'Look at your bills', env: 'bank' },
    });
    const token = link.split('/').at(-1) ?? '';
    await expect(person.finish(token, pass, 'done')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await person.finish(token, pass, 'no');
    expect(await matcha.call(owner, 'answer', { ask })).toMatchObject({ state: 'no' });
    expect(await matcha.call(owner, 'secrets', {})).toMatchObject({ only_me: 'elsewhere' });
    await matcha.call(owner, 'env.delete', { env: 'bank' });
  });
});
