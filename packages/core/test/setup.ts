import { type PageKind, type SiteMap, type Step, say } from '@matcha/blanks';
import type { Asking, Sending } from '@matcha/manifest';
import { MatchaError } from '@matcha/protocol';
import { vi } from 'vitest';
import {
  type Change,
  type DataAnswer,
  type Downloaded,
  type Environment,
  type Found,
  type Look,
  Matcha,
  type Only,
  type OpenDesk,
  type Parts,
  type Principal,
  type Runner,
  type RunnerHost,
  type Secret,
  type SendAnswer,
  type SignedIn,
  sealed,
  secretInfo,
  type Target,
  type Taught,
  type TimelineEvent,
  type Vault,
  type VaultDesk,
  type Visit,
  type WorkedOut,
} from '../src/index.ts';
import { roomHere } from './room.ts';

export const agent: Principal = {
  tenant: 'local',
  agent: 'a',
  environments: ['work', 'main'],
  may: 'act',
};
export const owner: Principal = { ...agent, environments: 'all' };

/** What reading a page gives, when everything went well. */
export const found = (values: Record<string, string>, more: Partial<Found> = {}): Found => ({
  ...{ values, rows: [], missing: {}, apart: [], more: false, notices: [], kind: 0 },
  ...{ url: 'https://www.example.com/tea/7', by: 'page', ...more },
});

/** The person has picked it before these tests begin. */
export const theirPassword = 'tall green kettle';

type Held = Secret & { id: string; environments: string[]; only_me: boolean };

/** Both sides of a vault, without locks or a database. The real one has tests of its own. */
function fakeVault() {
  const secrets: Held[] = [];
  let password: string | undefined = theirPassword;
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
    granted: async (_tenant, { id, only_me }) =>
      forAgents()
        .filter((item) => item.environments.includes(id) && (only_me || !item.only_me))
        .map(secretOf),
    everything: async () => forAgents().map(secretOf),
    put: async (_tenant, place, secret) => {
      if (named(secret.name)) throw new MatchaError('NEEDS_PERSON', 'Taken.');
      await desk.put(place, secret);
    },
    share: async (_tenant, name, env) => void named(name)?.environments.push(env),
    tag: async (_tenant, _place, names, tag, isOn) => {
      for (const item of secrets.filter(({ name }) => names.includes(name))) {
        const others = (item.tags ?? []).filter((one) => one !== tag);
        item.tags = isOn ? [...others, tag] : others;
      }
    },
    leave: async (_tenant, env) => {
      const here = forAgents();
      for (const item of here) item.environments = item.environments.filter((id) => id !== env);
    },
    onlyMe: async () =>
      isOpen ? 'open' : secrets.some(({ only_me }) => only_me) ? 'locked' : 'none',
    lock: async () => {
      isOpen = false;
    },
    known: async () => password !== undefined,
    choose: async (_tenant, picked) => {
      if (picked.length < 5) throw new MatchaError('BAD_INPUT', 'Too short.');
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
  const forgetPassword = () => {
    password = undefined;
  };
  return { secrets, vault, forgetPassword };
}

/** A Matcha with everything around it faked, so these tests need no browser and no files. */
export function setup(readings: Found[] = [], more: Partial<Parts> = {}, map?: SiteMap) {
  const maps = new Map(map && [[map.site, map]]);
  const manifests = new Map<string, string>();
  const log: TimelineEvent[] = [];
  const released = vi.fn();
  const tab = { tab: 't1', url: 'https://www.example.com/', title: 'Example' };
  const { secrets, vault, forgetPassword } = fakeVault();
  const browsers: ReturnType<typeof browser>[] = [];

  const browser = () => {
    let gone = () => {};
    const lines = Array.from({ length: 200 }, (_, index) => `link "Line ${index}" [e${index}]`);
    const look = async (): Promise<Look> => ({ ...tab, lines, hidden: [], notices: [] });
    const act = async (): Promise<Change> => ({
      ...tab,
      ...{
        added: ['new'],
        gone: [],
        now: ['+ new'],
        hidden: [],
        notices: [],
        what: 'button "Buy"',
      },
    });
    return {
      tabs: vi.fn(async () => [tab]),
      open: vi.fn((_url: string, _only?: Only) => look()),
      go: vi.fn(look),
      look: vi.fn(look),
      act: vi.fn(act),
      glance: vi.fn(async (url: string, _words: string[]) => ({
        ...{ url, title: 'Example', status: 200 as number | undefined },
        lines: ['# Example', '"Likes: 7"', '"Something else"'],
      })),
      find: vi.fn(async (): Promise<Target> => ({ ref: 'e1', is: 'button' })),
      wait: vi.fn(async () => ({ ...tab, found: true })),
      settle: vi.fn(async () => {}),
      fill: vi.fn(act),
      upload: vi.fn(act),
      download: vi.fn(
        async (): Promise<Downloaded> => ({
          files: [{ name: 'report.csv', data: btoa('Tea,12'), size: 6, hidden: [] }],
          ...{ problems: [], notices: [] },
        }),
      ),
      screenshot: vi.fn(async () => ({
        ...{ ...tab, picture: btoa('a picture'), hidden: ['covered'], notices: [] },
      })),
      signIn: vi.fn(
        async (): Promise<SignedIn> => ({ ...(await look()), signed_in: true, did: [] }),
      ),
      signedIn: vi.fn(
        async (_tab: string, _secret: string, { did }: { did: string[] }): Promise<SignedIn> => ({
          ...{ ...(await look()), signed_in: true, did },
        }),
      ),
      request: vi.fn(async () => ({ status: 200, type: 'text/plain', headers: {}, body: 'hi' })),
      get: vi.fn(
        async ({ address }: Omit<Asking, 'do'>): Promise<DataAnswer> => ({
          ...{ url: address, status: 200, values: {}, rows: [], missing: {} },
        }),
      ),
      send: vi.fn(
        async ({ address }: Omit<Sending, 'do'>): Promise<SendAnswer> => ({
          ...{ url: address, status: 200, values: {}, rows: [], missing: {} },
        }),
      ),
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
      requestOf: vi.fn(async (_tab: string, request: string) => ({
        ...{ request, method: 'GET', url: 'https://www.example.com/fetch', type: 'fetch' },
        ...{ status: 200, body: 'x'.repeat(1000) },
      })),
      workOut: vi.fn(
        async (
          _tab: string,
          _values: Record<string, string>,
          _seen: Record<string, string>,
        ): Promise<WorkedOut> => ({
          ...{
            url: tab.url,
            notices: [],
            refused: [],
            sent: [],
            ways: [],
            unclear: [],
            silent: [],
            copied: [],
          },
        }),
      ),
      landed: vi.fn(
        async (..._: Parameters<Runner['landed']>): ReturnType<Runner['landed']> => undefined,
      ),
      read: vi.fn(async (_visit: Visit) => readings.shift() ?? found({})),
      findAgain: vi.fn(async (): Promise<PageKind | undefined> => undefined),
      teach: vi.fn(async (): Promise<Taught> => {
        throw new Error('Not in this test.');
      }),
      watch: vi.fn(async (): Promise<Awaited<ReturnType<Runner['watch']>>> => undefined),
      perform: vi.fn(async (_tab: string, steps: Step[]) => ({
        ...{ did: steps.map(say), problem: undefined as string | undefined },
      })),
      picture: vi.fn(async () => ({ data: '', width: 1280, height: 800 })),
      hand: vi.fn(async () => {}),
      stop: vi.fn(async () => gone()),
      gone: new Promise<void>((resolve) => {
        gone = resolve;
      }),
    };
  };
  const start = vi.fn(async ({ toHide }: Parameters<RunnerHost['start']>[0]) => {
    const made = browser();
    browsers.push(made);
    return sealed(made as unknown as Runner, toHide);
  });

  const admit = vi.fn(async () => ({ pass: 'a pass', certificate: 'PEM' }));
  const copy = vi.fn(async () => ({ notices: ['Not everything.'] }));
  /** The windows that a person got for themselves. `leave` is what they do to close one. */
  const windows: { tab: string | undefined; leave: () => void; close: () => Promise<void> }[] = [];
  const lend = vi.fn(async (from: Runner, tab?: string) => {
    await from.stop();
    let leave = () => {};
    const closed = new Promise<void>((resolve) => {
      leave = resolve;
    });
    const close = vi.fn(async () => leave());
    windows.push({ tab, leave, close });
    return { closed, close };
  });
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
    runners: { start, copy, lend },
    courier: { admit },
    room: roomHere,
    vault,
    desk: vault,
    maps: {
      find: async (_tenant, host) => maps.get(host),
      change: async (_tenant, host, change) => {
        const next = change(maps.get(host));
        if (next) maps.set(host, next);
      },
    },
    manifests: {
      all: async () =>
        [...manifests].map(([site, code]) => ({ site, code, place: `a file for ${site}` })),
      write: async (_tenant, site, code) => void manifests.set(site, code),
    },
    timeline: {
      add: async (event) => void log.push(event),
      last: async (_tenant, which, count) =>
        log.filter(({ env = '' }) => which === 'all' || which.includes(env)).slice(-count),
    },
    linkFor: (path) => `https://matcha.test${path}`,
    ...more,
  });
  const state = { log, secrets, environments, maps, manifests, forgetPassword };
  return { matcha, vault, browsers, windows, start, copy, admit, released, ...state };
}
