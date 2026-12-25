import { MatchaError } from '@matcha/protocol';
import { type PagesResult, parseSheet } from '@matcha/shortcuts';
import { vi } from 'vitest';
import {
  type Change,
  type Environment,
  type Look,
  Matcha,
  type Parts,
  type Principal,
  type Runner,
  type Secret,
  type TimelineEvent,
} from '../src/index.ts';

export const agent: Principal = {
  tenant: 'local',
  agent: 'a',
  environments: ['work', 'main'],
  may: 'act',
};
export const owner: Principal = { ...agent, environments: 'all' };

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

export const rowsOf = (...names: string[]): PagesResult & { ok: true } => ({
  ok: true,
  rows: names.map((name) => ({ name })),
  more: false,
  notices: [],
});

/** A Matcha with everything around it faked, so these tests need no browser and no files. */
export function setup(outcomes: PagesResult[] = [], more: Partial<Parts> = {}) {
  const log: TimelineEvent[] = [];
  const released = vi.fn();
  const tab = { tab: 't1', url: 'https://www.example.com/', title: 'Example' };
  const secrets: (Secret & { env: string })[] = [];
  const browsers: ReturnType<typeof browser>[] = [];

  const browser = () => {
    let gone = () => {};
    const lines = Array.from({ length: 200 }, (_, index) => `link "Line ${index}" [e${index}]`);
    const look = async (): Promise<Look> => ({ ...tab, lines, hidden: [], notices: [] });
    const act = async (): Promise<Change> => ({
      ...tab,
      ...{ added: ['new'], gone: [], hidden: [], notices: [], what: 'button "Buy"' },
    });
    return {
      tabs: vi.fn(async () => [tab]),
      open: vi.fn(look),
      go: vi.fn(look),
      look: vi.fn(look),
      act: vi.fn(act),
      fill: vi.fn(act),
      requests: vi.fn(async () =>
        ['fetch', 'image', 'document'].map((type, index) => ({
          request: `r${index}`,
          method: 'GET',
          url: `https://www.example.com/${type}`,
          type,
          status: 200,
        })),
      ),
      body: vi.fn(async () => 'x'.repeat(1000)),
      tryWay: vi.fn(async () => outcomes.shift() ?? rowsOf('default')),
      picture: vi.fn(async () => ({ data: '', width: 1280, height: 800 })),
      hand: vi.fn(async () => {}),
      stop: vi.fn(async () => gone()),
      gone: new Promise<void>((resolve) => {
        gone = resolve;
      }),
    };
  };
  const start = vi.fn(async () => {
    const made = browser();
    browsers.push(made);
    return made as unknown as Runner;
  });

  const environments: Environment[] = ['work', 'home'].map((id) => ({
    tenant: 'local',
    id,
    settings: {},
  }));
  let code: string | undefined;
  const matcha = new Matcha({
    environments: {
      list: async () => environments,
      create: async (environment) => void environments.push(environment),
      lease: async (_tenant, id) => {
        const environment = environments.find((item) => item.id === id);
        if (!environment) throw new MatchaError('NOT_FOUND', 'No such environment.');
        return { environment, release: async () => released() };
      },
    },
    runners: { start },
    vault: {
      names: async (_tenant, env) =>
        secrets.filter((item) => item.env === env).map(({ value: _, env: __, ...info }) => info),
      granted: async () => [],
      put: async (_tenant, env, secret, replace) => {
        const at = secrets.findIndex((item) => item.env === env && item.name === secret.name);
        if (at >= 0 && !replace) throw new MatchaError('NEEDS_PERSON', 'Taken.');
        secrets.splice(at >= 0 ? at : secrets.length, 1, { ...secret, env });
      },
    },
    sheets: {
      find: async (_tenant, host) => (host === 'www.example.com' ? { own: sheet } : {}),
      save: async () => {},
    },
    timeline: {
      add: async (event) => void log.push(event),
      last: async (_tenant, which, count) =>
        log.filter(({ env = '' }) => which === 'all' || which.includes(env)).slice(-count),
    },
    people: {
      known: async () => code !== undefined,
      choose: async (_tenant, picked) => {
        code = picked;
      },
      check: async (_tenant, given) => given === code,
    },
    linkFor: (token) => `https://matcha.test/ask/${token}`,
    ...more,
  });
  return { matcha, browsers, start, released, log, secrets };
}
