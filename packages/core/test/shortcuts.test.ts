import { describe, expect, it } from 'vitest';
import { BOT_CHECK } from '../src/bots.ts';
import type { Target } from '../src/ports.ts';
import { agent, owner, setup } from './setup.ts';

const code = (inside: string, site = 'example.com') => `
import { click, fill, go, image, press, see, site } from 'matcha';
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
    expect(browser.open.mock.calls).toEqual([['https://example.com/in/jane%20doe']]);
    expect(browser.go).not.toHaveBeenCalled();
    expect(acts()).toEqual([
      { do: 'click', ref: 'e1' },
      { do: 'type', ref: 'e2', text: 'Hi = {person}', enter: false },
      { do: 'press', key: 'Enter' },
    ]);
    expect(done).toMatchObject({ problems: [], not_done: [] });
    expect(done.did).toEqual(['Message', 'Your words', 'Enter', 'see:Sent']);
    // What was written is nobody's business.
    expect(log.at(-1)).toMatchObject({ call: 'run', target: 'example.com message' });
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
    expect(browser.open).toHaveBeenLastCalledWith('https://example.com:8080/in/bob');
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
    [['message', 'person=jane', 'text=[secret: shop]'], '"run" does not put in secrets'],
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
      next: 'docs shortcuts',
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
    expect(did).toEqual([]);
    expect(problems[0]?.problem).toContain('"Write to Jane"');
    expect(not_done).toEqual(['Message', 'Your words=Hi you', 'key:Enter', 'see:Sent']);
  });

  it('never goes on when it is on another site', async () => {
    const { browser, run, acts } = await start();
    const change = await browser.act();
    browser.act.mockClear();
    browser.act.mockResolvedValue({ ...change, url: 'https://evil.test/example.com' });
    const { problems, not_done } = await run('example.com', 'message', 'person=a', 'text=Hi');
    expect(problems[0]?.problem).toBe(
      'This is evil.test now, and the shortcut is for example.com.',
    );
    expect(not_done[0]).toBe('Your words=Hi');
    expect(acts()).toHaveLength(1);
  });

  it('stops at a check for robots', async () => {
    const { browser, run, acts } = await start();
    const page = await browser.look();
    browser.go.mockResolvedValue({ ...page, notices: [BOT_CHECK] });
    const { problems } = await run('t1', 'message', 'text=Hi');
    expect(problems[0]?.problem).toBe(BOT_CHECK);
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
