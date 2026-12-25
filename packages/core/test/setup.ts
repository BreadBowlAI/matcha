import { MatchaError } from '@matcha/protocol';
import { type PagesResult, parseSheet } from '@matcha/shortcuts';
import { vi } from 'vitest';
import {
  type Change,
  type Environment,
  type Look,
  Matcha,
  type OpenDesk,
  type Parts,
  type Principal,
  type Runner,
  type Secret,
  type SignedIn,
  secretInfo,
  type TimelineEvent,
  type Vault,
  type VaultDesk,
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

type Held = Secret & { id: string; environments: string[]; only_me: boolean };

/** Both sides of a vault, without locks or a database. The real one has tests of its own. */
function fakeVault() {
  const secrets: Held[] = [];
  let password: string | undefined;
  let isOpen = false;
  const secretOf = ({ id: _, environments: __, only_me: ___, ...secret }: Held): Secret => secret;
  const keptOf = (item: Held) => {
    const { id, environments, only_me } = item;
    return { ...secretInfo(secretOf(item)), id, environments, only_me };
  };
  const forAgents = () => secrets.filter(({ only_me }) => isOpen || !only_me);
  const named = (name: string) => secrets.find((item) => item.name === name);
  const add = (item: Omit<Held, 'id'>) =>
    void secrets.push({ ...item, id: `id-${secrets.length + 1}` });

  const desk: OpenDesk = {
    items: async () => secrets.map(keptOf),
    item: async (id) => {
      const found = secrets.find((item) => item.id === id);
      return found && { ...found, past: [], made_at: '', changed_at: '' };
    },
    put: async ({ id, only_me = false }, secret) => {
      const old = named(secret.name);
      if (old) Object.assign(old, secret);
      else add({ ...secret, environments: [id], only_me });
    },
    save: async (drafts) => {
      for (const { id, code, note: _, ...draft } of drafts) {
        const old = secrets.find((item) => item.id === id);
        const codes = code === 'none' ? undefined : (code ?? old?.code);
        if (old) Object.assign(old, draft, { code: codes });
        else add({ ...draft, code: codes });
      }
    },
    remove: async (id) => {
      const at = secrets.findIndex((item) => item.id === id);
      secrets.splice(at, 1);
    },
    unlock: async (environment, ids) => {
      isOpen = true;
      for (const item of secrets.filter(({ only_me }) => only_me)) {
        const others = item.environments.filter((id) => id !== environment);
        item.environments = ids.includes(item.id) ? [...others, environment] : others;
      }
    },
  };
  const vault: Vault & VaultDesk = {
    list: async () =>
      forAgents().map((item) => {
        const { id: _, ...kept } = keptOf(item);
        return kept;
      }),
    granted: async (_tenant, env) =>
      forAgents()
        .filter(({ environments }) => environments.includes(env))
        .map(secretOf),
    everything: async () => forAgents().map(secretOf),
    put: async (_tenant, place, secret) => {
      if (named(secret.name)) throw new MatchaError('NEEDS_PERSON', 'Taken.');
      await desk.put(place, secret);
    },
    share: async (_tenant, name, env) => void named(name)?.environments.push(env),
    leave: async (_tenant, env) => {
      for (const item of secrets) item.environments = item.environments.filter((id) => id !== env);
    },
    onlyMe: async () =>
      isOpen ? 'open' : secrets.some(({ only_me }) => only_me) ? 'locked' : 'none',
    lock: async () => {
      isOpen = false;
    },
    known: async () => password !== undefined,
    choose: async (_tenant, picked) => {
      password = picked;
      return { recovery: 'THE-PAPER' };
    },
    open: async (_tenant, proof) =>
      'password' in proof && proof.password === password ? desk : undefined,
    setPassword: async (_tenant, proof, next) => {
      const isTheirs =
        'password' in proof ? proof.password === password : proof.recovery === 'THE-PAPER';
      if (isTheirs) password = next;
      return isTheirs;
    },
    renew: async (_tenant, given) =>
      given === password ? { recovery: 'ANOTHER-PAPER' } : undefined,
  };
  return { secrets, vault };
}

/** A Matcha with everything around it faked, so these tests need no browser and no files. */
export function setup(outcomes: PagesResult[] = [], more: Partial<Parts> = {}) {
  const log: TimelineEvent[] = [];
  const released = vi.fn();
  const tab = { tab: 't1', url: 'https://www.example.com/', title: 'Example' };
  const { secrets, vault } = fakeVault();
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
      signIn: vi.fn(
        async (): Promise<SignedIn> => ({ ...(await look()), signed_in: true, did: [] }),
      ),
      request: vi.fn(async () => ({ status: 200, type: 'text/plain', headers: {}, body: 'hi' })),
      sites: vi.fn(async () => [{ site: 'example.com', cookies: 2, storage: true }]),
      close: vi.fn(async () => {}),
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

  const admit = vi.fn(async () => ({ pass: 'a pass', certificate: 'PEM' }));
  const copy = vi.fn(async () => ({ notices: ['Not everything.'] }));
  const environments: Environment[] = ['work', 'home'].map((id) => ({
    tenant: 'local',
    id,
    settings: {},
  }));
  const matcha = new Matcha({
    environments: {
      list: async () => environments,
      create: async (environment) => void environments.push(environment),
      lease: async (_tenant, id) => {
        const environment = environments.find((item) => item.id === id);
        if (!environment) throw new MatchaError('NOT_FOUND', 'No such environment.');
        return { environment, release: async () => released() };
      },
      delete: async (_tenant, id) => {
        const at = environments.findIndex((item) => item.id === id);
        environments.splice(at, 1);
      },
    },
    runners: { start, copy },
    courier: { admit },
    vault,
    desk: vault,
    sheets: {
      find: async (_tenant, host) => (host === 'www.example.com' ? { own: sheet } : {}),
      save: async () => {},
    },
    timeline: {
      add: async (event) => void log.push(event),
      last: async (_tenant, which, count) =>
        log.filter(({ env = '' }) => which === 'all' || which.includes(env)).slice(-count),
    },
    linkFor: (path) => `https://matcha.test${path}`,
    ...more,
  });
  return { matcha, vault, browsers, start, copy, admit, released, log, secrets, environments };
}
