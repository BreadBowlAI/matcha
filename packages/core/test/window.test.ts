import { describe, expect, it } from 'vitest';
import type { RunnerHost } from '../src/index.ts';
import { agent, owner, theirPassword as password, setup } from './setup.ts';

type Made = ReturnType<typeof setup>;

/** A person who opened the agent's link, and gave their password. */
const helping = async (made: Made = setup()) => {
  const { matcha } = made;
  const { ask, link } = await matcha.call(agent, 'ask', {
    ...{ kind: 'help', about: 'Sign in', tab: 't1' },
  });
  const token = link.split('/').at(-1) ?? '';
  const { pass } = await matcha.person.enter('local', password);
  return { ...made, ask, token, pass, person: matcha.person };
};

describe('a browser with a window', () => {
  it('starts again with one, and without', async () => {
    const { matcha, start, browsers, released } = setup();
    await matcha.call(agent, 'look', { tab: 't1' });
    const tabs = [expect.objectContaining({ tab: 't1' })];
    expect(await matcha.call(agent, 'window', {})).toMatchObject({ window: true, tabs });
    expect(await matcha.call(agent, 'window', { off: true })).toMatchObject({ window: false });
    expect(start.mock.calls.map(([{ window }]) => window)).toEqual([undefined, true, false]);
    expect(browsers.map(({ stop }) => stop.mock.calls.length)).toEqual([1, 1, 0]);
    // It is the same open environment all the time.
    expect(released).not.toHaveBeenCalled();
    await matcha.stop();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it('keeps a temporary environment', async () => {
    const { matcha, environments } = setup();
    const env = 'errand';
    await matcha.call(owner, 'env.new', { env, temporary: true });
    await matcha.call(owner, 'window', { env });
    expect(environments.map(({ id }) => id)).toContain(env);
    await matcha.call(owner, 'env.close', { env });
    expect(environments.map(({ id }) => id)).not.toContain(env);
  });

  it('goes on as before when there is no window to be had', async () => {
    const { matcha, start, released } = setup();
    await matcha.call(agent, 'look', { tab: 't1' });
    start.mockRejectedValueOnce(new Error('No screen after all.'));
    await expect(matcha.call(agent, 'window', {})).rejects.toBeDefined();
    await matcha.call(agent, 'look', { tab: 't1' });
    expect(start.mock.calls.at(-1)?.[0].window).toBe(false);
    expect(released).not.toHaveBeenCalled();
  });

  it('says so where there is no screen', async () => {
    const runners: RunnerHost = { start: setup().start, copy: setup().copy };
    const { matcha, person, token, pass, start } = await helping(setup([], { runners }));
    await expect(matcha.call(agent, 'window', {})).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
    expect(start).not.toHaveBeenCalled();
    expect(await person.see(token, pass)).toMatchObject({ window: undefined });
    await expect(person.window(token, pass)).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
  });
});

describe('a window that a person has for themselves', () => {
  it('is theirs until they are done', async () => {
    const { matcha, ask, token, pass, person, windows, browsers, log } = await helping();
    expect(await person.see(token, pass)).toMatchObject({ window: 'can', tab: 't1' });
    await person.window(token, pass);
    expect(windows).toMatchObject([{ tab: 't1' }]);
    expect(await person.see(token, pass)).toMatchObject({ window: 'open', tabs: [], tab: 't1' });
    expect(log.at(-1)).toMatchObject({ call: 'opened a window', target: 't1' });

    // Matcha has no browser meanwhile, and opens none on the same files.
    const busy = { code: 'PERSON_BUSY', next: `answer ${ask}` };
    await expect(matcha.call(agent, 'look', { tab: 't1' })).rejects.toMatchObject(busy);
    await expect(matcha.call(agent, 'open', { url: 'a.test' })).rejects.toMatchObject(busy);
    await expect(person.picture(token, pass, 't1')).rejects.toMatchObject(busy);
    expect(await matcha.call(agent, 'status', {})).toMatchObject({
      environments: expect.arrayContaining([expect.objectContaining({ with_person: true })]),
      asks: [{ ask }],
    });
    expect(browsers).toHaveLength(1);

    await person.finish(token, pass, 'done');
    expect(windows[0]?.close).toHaveBeenCalledTimes(1);
    expect(browsers).toHaveLength(2);
    expect(await matcha.call(agent, 'answer', { ask })).toMatchObject({ state: 'done' });
    await matcha.call(agent, 'look', { tab: 't1' });
  });

  it('comes back when they close it, and their ask stays open', async () => {
    const { matcha, ask, token, pass, person, windows } = await helping();
    await person.window(token, pass);
    windows[0]?.leave();
    await expect.poll(() => person.see(token, pass)).toMatchObject({ window: 'can' });
    await matcha.call(agent, 'look', { tab: 't1' });
    const { state } = await matcha.call(agent, 'answer', { ask, seconds: 0 });
    expect(state).toBe('helping');
    await person.window(token, pass);
    expect(windows).toHaveLength(2);
  });

  it('is only for who was asked for help', async () => {
    const { matcha, token, person, windows } = await helping();
    await expect(person.window(token, 'a guess')).rejects.toMatchObject({ code: 'LOCKED' });
    const { link } = await matcha.call(agent, 'ask', { kind: 'yes', about: 'Is that right?' });
    const { pass } = await person.enter('local', password);
    const yes = link.split('/').at(-1) ?? '';
    await expect(person.window(yes, pass)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    expect(windows).toEqual([]);
  });

  it('closes with Matcha', async () => {
    const { matcha, token, pass, person, windows, browsers, released } = await helping();
    await person.window(token, pass);
    await matcha.stop();
    expect(windows[0]?.close).toHaveBeenCalledTimes(1);
    expect(browsers).toHaveLength(1);
    expect(released).toHaveBeenCalledTimes(1);
  });
});
