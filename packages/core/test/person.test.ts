import type { RequestOf } from '@matcha/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agent, setup } from './setup.ts';

afterEach(() => {
  vi.useRealTimers();
});

const code = 'green tea';
const askFor = async (request: RequestOf<'ask'>) => {
  const made = setup();
  const { ask, link } = await made.matcha.call(agent, 'ask', request);
  const token = link.split('/').at(-1) ?? '';
  return { ...made, ask, token, person: made.matcha.person };
};
const help = { kind: 'help', about: 'Type the text code', tab: 't1' } as const;

describe('asking a person', () => {
  it('waits for the answer, and passes on what they wrote', async () => {
    const { matcha, ask, token, person } = await askFor({ kind: 'yes', about: 'Buy it for $20?' });
    expect(await matcha.call(agent, 'answer', { ask, seconds: 0 })).toMatchObject({
      state: 'waiting',
    });
    const { pass } = await person.enter(token, code);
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
    const { pass } = await person.enter(token, code);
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
      const { pass } = await person.enter(token, code);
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
      return { ...rest, token, ...(await person.enter(token, code)) };
    };
    const show = await ask({ kind: 'show', about: 'Your new login', name: 'shop' });
    const shown = await person.showSecret(show.token, show.pass);
    expect(shown).toMatchObject({ value: secrets[0]?.value, passkeys: 0 });
    expect(log.map(({ call }) => call)).toContain('saw the secret');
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
      const { pass } = await person.enter(token, code);
      expect(await person.see(token, pass)).toMatchObject({ secret: { sites: more.site } });
      await person.finish(token, pass, answer);
      expect(secrets[0]?.sites).toEqual(sites);
    }
  });

  it('needs to know which tab, and which secret', async () => {
    const { matcha } = setup();
    for (const request of [
      { kind: 'help', about: 'x' },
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
    const { pass } = await person.enter(token, code);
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
    expect(await person.hello(token)).toEqual({ known: false });
    await person.enter(token, code);
    expect(await person.hello(token)).toEqual({ known: true });
    for (const work of [
      () => person.see(token, ''),
      () => person.picture(token, 'guess', 't1'),
      () => person.hand(token, 'guess', 't1', { do: 'key', key: 'Enter' }),
      () => person.finish(token, 'guess', 'done'),
      () => person.giveSecret(token, 'guess', { value: 'a new value' }),
    ]) {
      await expect(work()).rejects.toThrow('Give your code first.');
    }
    await expect(person.hello('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stops guessing after five tries, even all at once', async () => {
    vi.useFakeTimers();
    const { token, person } = await askFor(help);
    await person.enter(token, code);
    const guesses = Array.from({ length: 50 }, (_, index) => person.enter(token, `guess ${index}`));
    const problems = await Promise.all(guesses.map((guess) => guess.catch(String)));
    expect(problems.filter((problem) => /not the code/.test(String(problem)))).toHaveLength(5);
    await expect(person.enter(token, code)).rejects.toThrow(/Too many/);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await person.enter(token, code);
  });

  it('opens one ask only, and shows a tab only when asked for help', async () => {
    const { matcha, token, person } = await askFor(help);
    const { link } = await matcha.call(agent, 'ask', { kind: 'yes', about: 'Is that right?' });
    const yes = link.split('/').at(-1) ?? '';
    const { pass } = await person.enter(token, code);
    await expect(person.see(yes, pass)).rejects.toThrow('Give your code first.');
    const { pass: other } = await person.enter(yes, code);
    await expect(person.picture(yes, other, 't1')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(person.hand(yes, other, 't1', { do: 'key', key: 'Enter' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });
});
