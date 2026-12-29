import { describe, expect, it } from 'vitest';
import type { RunnerHost } from '../src/index.ts';
import { agent, owner, theirPassword as password, setup } from './setup.ts';

/** An agent that needs a hand with t1. */
const asking = async (made = setup(), live = false, who = agent) => {
  const wanted = { kind: 'help' as const, about: 'Sign in', tab: 't1', live };
  const asked = await made.matcha.call<'ask'>(who, 'ask', wanted);
  const token = asked.link.split('/').at(-1) ?? '';
  const visit = async () => (await made.matcha.person.enter('local', password)).pass;
  return { ...made, ...asked, token, visit, person: made.matcha.person };
};
const busy = (ask: string) => ({ code: 'PERSON_BUSY', next: `answer ${ask}` });

describe('a person that an agent needs', () => {
  it('gets the tab in a window, and closing it means done', async () => {
    const { matcha, ask, window, windows, browsers, log } = await asking();
    expect(window).toBe(true);
    expect(windows).toMatchObject([{ tab: 't1' }]);
    expect(log).toContainEqual(expect.objectContaining({ call: 'got a window', target: 't1' }));

    // Matcha has no browser meanwhile, and opens none on the same files.
    await expect(matcha.call(agent, 'look', { tab: 't1' })).rejects.toMatchObject(busy(ask));
    await expect(matcha.call(agent, 'open', { url: 'a.test' })).rejects.toMatchObject(busy(ask));
    expect(await matcha.call(agent, 'status', {})).toMatchObject({
      environments: expect.arrayContaining([expect.objectContaining({ with_person: true })]),
      asks: [{ ask, state: 'waiting' }],
    });
    expect(browsers).toHaveLength(1);

    const answer = matcha.call(agent, 'answer', { ask });
    windows[0]?.leave();
    expect(await answer).toMatchObject({ state: 'done', tab: 't1' });

    // Nothing starts before someone needs it, and then only one does.
    const [work] = (await matcha.call<'status'>(agent, 'status', {})).environments;
    expect(work).toMatchObject({ open: false, tabs: [] });
    expect(browsers).toHaveLength(1);
    const look = () => matcha.call(agent, 'look', { tab: 't1' });
    await Promise.all([look(), look()]);
    expect(browsers).toHaveLength(2);
  });

  it('gets another one, also when the agent did nothing in between', async () => {
    const { matcha, ask, windows } = await asking();
    windows[0]?.leave();
    await matcha.call(agent, 'answer', { ask });
    const again = { kind: 'help', about: 'Now the code', tab: 't1' };
    expect(await matcha.call(agent, 'ask', again)).toMatchObject({ window: true });
    expect(windows).toHaveLength(2);
  });

  it('can have it on their phone instead', async () => {
    const { matcha, ask, token, visit, person, windows, browsers } = await asking();
    const pass = await visit();
    expect(await person.see(token, pass)).toMatchObject({ in_window: true, tabs: [], tab: 't1' });
    await expect(person.picture(token, pass, 't1')).rejects.toMatchObject(busy(ask));

    await person.comeHere(token, pass);
    expect(windows[0]?.close).toHaveBeenCalledTimes(1);
    expect(browsers).toHaveLength(2);
    const seen = await person.see(token, pass);
    expect(seen).toMatchObject({ state: 'helping', tab: 't1' });
    expect(seen.in_window).toBeUndefined();
    await person.finish(token, pass, 'done');
    expect(await matcha.call(agent, 'answer', { ask })).toMatchObject({ state: 'done' });
  });

  it('can also say on the page that they are done', async () => {
    const { matcha, ask, token, visit, person, windows, browsers } = await asking();
    await person.finish(token, await visit(), 'no', 'I lost my phone');
    expect(windows[0]?.close).toHaveBeenCalledTimes(1);
    expect(browsers).toHaveLength(2);
    const said = { state: 'no', note: 'I lost my phone' };
    expect(await matcha.call(agent, 'answer', { ask })).toMatchObject(said);
  });

  it('gets the page just as it is when it may not load again', async () => {
    const { window, windows, browsers, token, visit, person } = await asking(setup(), true);
    expect(window).toBeUndefined();
    expect(windows).toEqual([]);
    expect(browsers).toHaveLength(1);
    expect((await person.see(token, await visit())).in_window).toBeUndefined();
  });

  it.each([
    ['there is no screen', () => ({ start: setup().start, copy: setup().copy }) as RunnerHost],
    [
      'the window does not open',
      () => {
        const lend = async (from: { stop(): Promise<void> }) => {
          await from.stop();
          throw new Error('No screen after all.');
        };
        return { start: setup().start, copy: setup().copy, lend } as RunnerHost;
      },
    ],
  ])('still has the link when %s', async (_why, runners) => {
    const made = await asking(setup([], { runners: runners() }));
    const { matcha, window, ask, token, visit, person } = made;
    expect(window).toBeUndefined();
    await matcha.call(agent, 'look', { tab: 't1' });
    await person.finish(token, await visit(), 'done');
    expect(await matcha.call(agent, 'answer', { ask })).toMatchObject({ state: 'done' });
  });

  it('is not disturbed for anything else, or by who may only look', async () => {
    const made = setup();
    await made.matcha.call(agent, 'ask', { kind: 'yes', about: 'Is that right?' });
    const { window } = await asking(made, false, { ...agent, may: 'read' });
    expect(window).toBeUndefined();
    expect(made.windows).toEqual([]);
  });

  it('loses the window when Matcha stops', async () => {
    const { matcha, windows, browsers, released } = await asking();
    await matcha.stop();
    expect(windows[0]?.close).toHaveBeenCalledTimes(1);
    expect(browsers).toHaveLength(1);
    expect(released).toHaveBeenCalledTimes(1);
  });

  it('can keep a temporary environment open', async () => {
    const { matcha, environments, windows } = setup();
    const env = 'errand';
    await matcha.call(owner, 'env.new', { env, temporary: true });
    const { ask } = await matcha.call(owner, 'ask', {
      ...{ env, kind: 'help', about: 'Sign in', tab: 't1' },
    });
    windows[0]?.leave();
    await matcha.call(owner, 'answer', { ask });
    expect(environments.map(({ id }) => id)).toContain(env);
    await matcha.call(owner, 'env.close', { env });
    expect(environments.map(({ id }) => id)).not.toContain(env);
  });
});
