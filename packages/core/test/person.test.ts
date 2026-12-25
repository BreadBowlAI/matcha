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
    await person.giveSecret(token, pass, 'their own password', 'sam');
    const answer = await matcha.call(agent, 'answer', { ask });
    expect(answer).toMatchObject({
      state: 'done',
      secret: { name: 'github', username: 'sam', sites: ['github.com'] },
    });
    expect(secrets).toMatchObject([
      { env: 'main', name: 'github', username: 'sam', value: 'their own password' },
    ]);
    const all = JSON.stringify([answer, log, await matcha.call(agent, 'secrets', {})]);
    expect(all).not.toContain('their own password');
  });

  it('needs to know which tab, and which secret', async () => {
    const { matcha } = setup();
    for (const request of [
      { kind: 'help', about: 'x' },
      { kind: 'secret', about: 'x' },
      { kind: 'secret', about: 'x', name: 'a', site: ['co.uk'] },
      { kind: 'secret', about: 'x', name: 'a', site: ['https://co.uk/login'] },
      { kind: 'secret', about: 'x', name: 'a' },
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
      () => person.giveSecret(token, 'guess', 'a new value'),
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
