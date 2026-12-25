import { MatchaError } from '@matcha/protocol';
import { parseSheet } from '@matcha/shortcuts';
import { describe, expect, it, vi } from 'vitest';
import {
  type Environment,
  Matcha,
  type Principal,
  type Runner,
  type TimelineEvent,
  type WayOutcome,
} from '../src/index.ts';

const sheet = parseSheet(`
version: 1
site: www.example.com
shortcuts:
  find:
    about: Find
    kind: read
    inputs: { q: { about: Words } }
    ways:
      - { via: request, get: '/a?q={q}', read: { from: json, rows: '.', fields: { name: n } } }
      - { via: page, open: '/b?q={q}', read: { from: html, rows: a, fields: { name: b } } }
  buy:
    about: Buy
    kind: write
    ways: [{ via: page, open: /c, read: { from: html, rows: a, fields: { name: b } } }]
`);

function setup(outcomes: WayOutcome[] = []) {
  const log: TimelineEvent[] = [];
  const released = vi.fn();
  const tab = { tab: 't1', url: 'https://www.example.com/', title: 'Example' };
  let gone = () => {};
  const runner = {
    tabs: vi.fn(async () => [tab]),
    observe: vi.fn(async () => ({ ...tab, page: 'x'.repeat(1000), hidden: [], notices: [] })),
    act: vi.fn(async () => tab),
    tryWay: vi.fn(async () => outcomes.shift() ?? { ok: true, rows: [{ name: 'default' }] }),
    close: vi.fn(async () => gone()),
    gone: new Promise<void>((resolve) => {
      gone = resolve;
    }),
  };
  const start = vi.fn(async () => runner as unknown as Runner);
  const environments = ['work', 'home'].map(
    (id): Environment => ({ tenant: 'local', id, settings: {} }),
  );
  const matcha = new Matcha({
    environments: {
      list: async () => environments,
      create: async () => {},
      lease: async (_tenant, id) => {
        const environment = environments.find((item) => item.id === id);
        if (!environment) throw new MatchaError('NOT_FOUND', 'No such environment.');
        return { environment, release: async () => released() };
      },
    },
    runners: { start },
    vault: { names: async () => [], granted: async () => [] },
    sheets: { find: async (host) => (host === 'www.example.com' ? { own: sheet } : {}) },
    timeline: { add: async (event) => void log.push(event) },
  });
  return { matcha, runner, start, released, log };
}

const agent: Principal = { tenant: 'local', agent: 'a', environments: ['work'], may: 'act' };
const find = { env: 'work', site: 'www.example.com', name: 'find', inputs: { q: 'jane' } };

describe('who may do what', () => {
  it('shows and opens only the environments a key covers', async () => {
    const { matcha } = setup();
    expect(await matcha.call(agent, 'env.list', {})).toEqual({
      environments: [{ env: 'work', open: false }],
    });
    await expect(matcha.call(agent, 'env.open', { env: 'home' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });

  it('stops read-only keys from acting or filling', async () => {
    const { matcha, runner } = setup();
    const reader = { ...agent, may: 'read' } as const;
    await matcha.call(reader, 'env.open', { env: 'work' });
    const act = { env: 'work', tab: 't1', action: { do: 'click', ref: 'e1' } } as const;
    await expect(matcha.call(reader, 'tab.act', act)).rejects.toThrow(/only read/);
    const fill = { env: 'work', tab: 't1', ref: 'e1', secret: 's' };
    await expect(matcha.call(reader, 'vault.fill', fill)).rejects.toThrow(/only read/);
    expect(runner.act).not.toHaveBeenCalled();
  });

  it('lets nobody copy and paste, because that could move a secret to another site', async () => {
    const { matcha, runner } = setup();
    await matcha.call(agent, 'env.open', { env: 'work' });
    const press = (key: string) =>
      matcha.call(agent, 'tab.act', { env: 'work', tab: 't1', action: { do: 'press', key } });
    for (const key of ['Control+V', 'Meta+c', 'ControlOrMeta+X', 'Shift+Insert', 'Copy', 'Paste']) {
      await expect(press(key)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    expect(runner.act).not.toHaveBeenCalled();
    for (const key of ['Enter', 'Shift+Tab', 'j', '+']) await press(key);
  });

  it('refuses unknown calls and bad input', async () => {
    const { matcha } = setup();
    await expect(matcha.call(agent, 'toString', {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(matcha.call(agent, 'env.open' as string, {})).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
  });
});

describe('environments', () => {
  it('share one browser, and free the lock when closed', async () => {
    const { matcha, start, released } = setup();
    await Promise.all([1, 2, 3].map(() => matcha.call(agent, 'env.open', { env: 'work' })));
    expect(start).toHaveBeenCalledTimes(1);
    await matcha.call(agent, 'env.close', { env: 'work' });
    expect(released).toHaveBeenCalledTimes(1);
    await expect(matcha.call(agent, 'tab.list', { env: 'work' })).rejects.toThrow(/not open/);
    await matcha.call(agent, 'env.close', { env: 'work' });
  });

  it('free the lock when the browser fails to start, and can be tried again', async () => {
    const { matcha, start, released } = setup();
    start.mockRejectedValueOnce(new Error('no browser'));
    await expect(matcha.call(agent, 'env.open', { env: 'work' })).rejects.toThrow();
    expect(released).toHaveBeenCalledTimes(1);
    await matcha.call(agent, 'env.open', { env: 'work' });
  });

  it('notice when the browser disappears', async () => {
    const { matcha, runner, released } = setup();
    await matcha.call(agent, 'env.open', { env: 'work' });
    await runner.close();
    await vi.waitFor(() => expect(released).toHaveBeenCalled());
    await expect(matcha.call(agent, 'tab.list', { env: 'work' })).rejects.toThrow(/not open/);
  });
});

describe('shortcuts', () => {
  const brokenWay: WayOutcome = { ok: false, reason: 'broken', problem: 'changed' };

  it('falls back to the next way, and says so', async () => {
    const { matcha } = setup([brokenWay, { ok: true, rows: [{ name: 'Jane' }, { name: 'Jan' }] }]);
    await matcha.call(agent, 'env.open', { env: 'work' });
    expect(await matcha.call(agent, 'shortcut.run', { ...find, limit: 1 })).toEqual({
      status: 'complete',
      rows: [{ name: 'Jane' }],
      total: 2,
      used: 'page',
      tried: [{ way: 'request', problem: 'changed' }],
    });
  });

  it('gives up honestly when every way is broken', async () => {
    const { matcha } = setup([brokenWay, brokenWay]);
    await matcha.call(agent, 'env.open', { env: 'work' });
    await expect(matcha.call(agent, 'shortcut.run', find)).rejects.toMatchObject({
      code: 'SITE_CHANGED',
    });
  });

  it('stops at once when signed out, instead of trying other ways', async () => {
    const { matcha, runner } = setup([{ ok: false, reason: 'signed_out', problem: 'sign in' }]);
    await matcha.call(agent, 'env.open', { env: 'work' });
    await expect(matcha.call(agent, 'shortcut.run', find)).rejects.toMatchObject({
      code: 'LOGIN_EXPIRED',
    });
    expect(runner.tryWay).toHaveBeenCalledTimes(1);
  });

  it('never runs a shortcut that changes things', async () => {
    const { matcha, runner } = setup();
    await matcha.call(agent, 'env.open', { env: 'work' });
    const buy = { ...find, name: 'buy', inputs: {} };
    await expect(matcha.call(agent, 'shortcut.run', buy)).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
    });
    expect(runner.tryWay).not.toHaveBeenCalled();
  });
});

it('cuts long pages and says so', async () => {
  const { matcha } = setup();
  await matcha.call(agent, 'env.open', { env: 'work' });
  const seen = await matcha.call(agent, 'tab.observe', { env: 'work', tab: 't1', max_chars: 500 });
  expect(seen).toMatchObject({ cut: true, page: 'x'.repeat(500) });
});

it('logs what happened, but never what was typed or searched', async () => {
  const { matcha, log } = setup();
  await matcha.call(agent, 'env.open', { env: 'work' });
  const action = { do: 'type', ref: 'e1', text: 'private words' } as const;
  await matcha.call(agent, 'tab.act', { env: 'work', tab: 't1', action });
  await matcha.call(agent, 'shortcut.run', { ...find, inputs: { q: 'private person' } });
  await matcha.call(agent, 'nope' as string, { url: 'https://a.test/?private=1' }).catch(() => {});
  expect(log.map(({ call, target, result }) => [call, target, result])).toEqual([
    ['env.open', undefined, 'ok'],
    ['tab.act', 't1', 'ok'],
    ['shortcut.run', 'www.example.com find', 'ok'],
    ['unknown', 'a.test', 'NOT_FOUND'],
  ]);
  expect(JSON.stringify(log)).not.toContain('private');
});
