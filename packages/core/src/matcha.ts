import {
  type Action,
  checkSites,
  type ErrorCode,
  finishAddress,
  type InputOf,
  isOperation,
  MAIN,
  MatchaError,
  type OperationName,
  type OutputOf,
  operations,
  parseAddress,
  type RequestOf,
} from '@matcha/protocol';
import { checkInputs, parseSheet, type Sheet, writeSheet } from '@matcha/shortcuts';
import { Asks, infoOf, randomId } from './asks.ts';
import { hideRandom } from './hide.ts';
import { cut, narrow } from './outline.ts';
import { PersonDoor } from './person.ts';
import type {
  Change,
  EnvironmentStore,
  Look,
  People,
  Principal,
  Runner,
  RunnerHost,
  SheetSource,
  Timeline,
  Vault,
} from './ports.ts';

const IDLE_MS = 30 * 60_000;
/** How much of a new page to show at once. Enough for most, and "look" gives the rest. */
const START_OF_PAGE = 4000;
const MOST_ADDED = 60;
const MOST_GONE = 20;

export interface Parts {
  environments: EnvironmentStore;
  runners: RunnerHost;
  vault: Vault;
  sheets: SheetSource;
  timeline: Timeline;
  people: People;
  /** Turns the secret part of an ask into a full address. */
  linkFor: (token: string) => string;
  /** Browsers nobody used for this long are saved and stopped. */
  idleMs?: number | undefined;
}

interface Live {
  runner: Runner;
  /** Saves, stops the browser, and frees the lock. */
  stop(): Promise<void>;
}

type Handlers = {
  [N in OperationName]: (who: Principal, input: InputOf<N>) => Promise<OutputOf<N>>;
};

/** The gateway: who may do what, which way to try, and what gets logged. */
export class Matcha {
  /** The other way in, for the rare moment a person has to help. */
  readonly person: PersonDoor;
  readonly #parts: Parts;
  readonly #asks = new Asks();
  readonly #live = new Map<string, Promise<Live>>();
  readonly #idle = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(parts: Parts) {
    this.#parts = parts;
    this.person = new PersonDoor({
      asks: this.#asks,
      people: parts.people,
      vault: parts.vault,
      runner: (tenant, env) => this.#runner(tenant, env),
      log: ({ tenant, env, id }, call) =>
        parts.timeline.add({
          at: new Date().toISOString(),
          tenant,
          agent: 'person',
          call,
          env,
          target: id,
          result: 'ok',
          ms: 0,
        }),
    });
  }

  /** The agent's way in. The command line, HTTP, MCP and tests all come through here. */
  async call<N extends OperationName>(
    who: Principal,
    name: N,
    request: RequestOf<N>,
  ): Promise<OutputOf<N>>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown> {
    const started = Date.now();
    let result = 'ok';
    let what: string | undefined;
    try {
      const { what: used, ...output } = (await this.#run(who, name, request)) as { what?: string };
      what = used;
      return output;
    } catch (error) {
      const known = error instanceof MatchaError;
      result = known ? error.code : 'INTERNAL';
      if (known) throw error;
      throw new MatchaError('INTERNAL', 'Something went wrong inside Matcha.', { cause: error });
    } finally {
      await this.#parts.timeline.add({
        at: new Date().toISOString(),
        tenant: who.tenant,
        agent: who.agent,
        call: isOperation(name) ? name.replace('.', ' ') : 'unknown',
        ...describe(name, request, what),
        result,
        ms: Date.now() - started,
      });
    }
  }

  /** Saves and stops every browser. */
  async stop(): Promise<void> {
    for (const timer of this.#idle.values()) clearTimeout(timer);
    const live = [...this.#live.values()];
    await Promise.allSettled(live.map(async (one) => (await one).stop()));
  }

  async #run(who: Principal, name: string, request: unknown): Promise<unknown> {
    if (!isOperation(name)) throw new MatchaError('NOT_FOUND', `There is no command ${name}.`);
    const operation = operations[name];
    const parsed = operation.input.safeParse(request);
    if (!parsed.success) {
      const problems = parsed.error.issues.map(
        (i) => `${i.path.join('.') || 'input'}: ${i.message}`,
      );
      throw new MatchaError('BAD_INPUT', problems.join('\n'));
    }
    if (operation.kind === 'write' && who.may !== 'act') {
      throw new MatchaError('NOT_ALLOWED', 'This key can only read.');
    }
    const input = parsed.data as { env?: string; tab?: string };
    if (input.env && !mayUse(who, input.env)) {
      throw new MatchaError('NOT_ALLOWED', `This key can't use the environment ${input.env}.`, {
        next: 'status',
      });
    }
    const moves = operation.kind === 'write' || ['go', 'back', 'close', 'scroll'].includes(name);
    if (moves && input.env && input.tab) {
      const held = this.#asks.holds(who.tenant, input.env, input.tab);
      if (held) {
        throw new MatchaError('PERSON_BUSY', 'A person is using this tab right now.', {
          next: `answer ${held.id}`,
        });
      }
    }
    const handler = this.#handlers[name] as (who: Principal, input: unknown) => Promise<unknown>;
    return handler(who, input);
  }

  readonly #handlers: Handlers = {
    status: async (who) => {
      const all = await this.#parts.environments.list(who.tenant);
      const mine = all.filter(({ id }) => mayUse(who, id));
      return {
        environments: await Promise.all(
          mine.map(async ({ id }) => {
            const live = await this.#live.get(keyOf(who.tenant, id))?.catch(() => undefined);
            return { env: id, open: live !== undefined, tabs: (await live?.runner.tabs()) ?? [] };
          }),
        ),
        asks: this.#asks
          .list(who.tenant)
          .filter((ask) => ask.state === 'waiting' && mayUse(who, ask.env))
          .map(infoOf),
      };
    },
    log: async (who, { env, count }) => {
      const which = env ? [env] : who.environments;
      const events = await this.#parts.timeline.last(who.tenant, which, count + 1);
      return { events: events.slice(-count), more: events.length > count };
    },

    open: async (who, { env, url }) => start(await (await this.#runner(who.tenant, env)).open(url)),
    go: async (who, { env, tab, url }) =>
      start(await (await this.#runner(who.tenant, env)).go(tab, url)),
    back: async (who, { env, tab }) => start(await (await this.#runner(who.tenant, env)).back(tab)),
    close: async (who, { env, tab }) => {
      await (await this.#runner(who.tenant, env)).close(tab);
      return {};
    },

    look: async (who, { env, tab, find, actions, max }) => {
      const { lines, ...seen } = await (await this.#runner(who.tenant, env)).look(tab);
      // Cut only after hiding. Cutting first could leave half a secret that nothing matches.
      const { text, left_out } = cut(narrow(lines, { find, actions }), max);
      return { ...seen, page: text, left_out };
    },
    wait: async (who, { env, tab, text, seconds }) =>
      (await this.#runner(who.tenant, env)).wait(tab, text, seconds * 1000),
    click: (who, input) => this.#act(who, input, { do: 'click', ref: input.ref }),
    type: (who, input) => {
      const { ref, text, enter } = input;
      return this.#act(who, input, { do: 'type', ref, text, enter });
    },
    choose: (who, input) => {
      const { ref, option } = input;
      return this.#act(who, input, { do: 'choose', ref, option });
    },
    press: (who, input) => this.#act(who, input, { do: 'press', key: input.key }),
    scroll: (who, input) => this.#act(who, input, { do: 'scroll', to: input.to }),
    html: async (who, { env, tab, ref, max }) => {
      const { inside, html } = await (await this.#runner(who.tenant, env)).html(tab, ref);
      return { inside, html: html.slice(0, max), left_out: Math.max(0, html.length - max) };
    },
    network: async (who, { env, tab, request, find, all, max }) => {
      const runner = await this.#runner(who.tenant, env);
      if (request) {
        const body = await runner.body(tab, request);
        return { requests: [], body: body.slice(0, max), left_out: Math.max(0, body.length - max) };
      }
      const requests = (await runner.requests(tab)).filter(
        ({ type, url }) =>
          (all || ['document', 'xhr', 'fetch'].includes(type)) &&
          (!find || url.toLowerCase().includes(find.toLowerCase())),
      );
      return { requests: requests.slice(-100), left_out: Math.max(0, requests.length - 100) };
    },

    shortcuts: async (who, { site, sheet: whole }) => {
      const sheet = await this.#sheet(who.tenant, site);
      return {
        site,
        shortcuts: listShortcuts(sheet),
        ...(whole && sheet && { sheet: writeSheet(sheet) }),
      };
    },
    'shortcuts.save': async (who, { sheet: text }) => {
      const sheet = parseSheet(text, 'The cheat sheet');
      await this.#parts.sheets.save(who.tenant, sheet);
      return { site: sheet.site, shortcuts: listShortcuts(sheet) };
    },
    run: (who, input) => this.#runShortcut(who, input),

    secrets: async (who, { env }) => ({
      secrets: await this.#parts.vault.names(who.tenant, env),
    }),
    fill: async (who, { env, tab, ref, secret, user, enter }) =>
      changed(await (await this.#runner(who.tenant, env)).fill(tab, ref, secret, { user, enter })),
    'secret.new': async (who, { env, name, site, username, length }) => {
      const info = { name, kind: 'login' as const, sites: checkSites(site) };
      const secret = { ...info, ...(username && { username }) };
      await this.#keep(who.tenant, env, { ...secret, value: strongPassword(length) });
      return secret;
    },
    'secret.save': async (who, { env, tab, ref, name, kind, username }) =>
      (await this.#runner(who.tenant, env)).save(tab, ref, {
        name,
        kind,
        ...(username && { username }),
      }),

    ask: async (who, { env, kind, about, tab, name, site, username, secret_kind }) => {
      const wanted = { tenant: who.tenant, agent: who.agent, env, kind, about };
      if (kind === 'help') {
        if (!tab) throw new MatchaError('BAD_INPUT', 'Say which tab to show them: --tab t1');
        const tabs = await (await this.#runner(who.tenant, env)).tabs();
        if (!tabs.some((item) => item.tab === tab)) {
          throw new MatchaError('NOT_FOUND', `There is no tab ${tab}.`, { next: 'status' });
        }
      }
      if (kind === 'secret' && !name) {
        throw new MatchaError('BAD_INPUT', 'Say what to call it: --name github');
      }
      const secret =
        kind === 'secret' && name
          ? { name, kind: secret_kind, sites: checkSites(site), ...(username && { username }) }
          : undefined;
      const ask = this.#asks.make({ ...wanted, tab, ...(secret && { secret }) });
      return { ask: ask.id, link: this.#parts.linkFor(ask.token) };
    },
    answer: async (who, { ask: id, seconds }) => {
      const ask = this.#asks.get(who.tenant, id);
      if (!mayUse(who, ask.env)) throw new MatchaError('NOT_ALLOWED', "That isn't your ask.");
      await this.#asks.settled(ask, seconds * 1000);
      const given = ask.state === 'done' && ask.secret;
      return {
        ...infoOf(ask),
        ...(ask.note && { note: ask.note }),
        ...(given && { secret: given }),
      };
    },

    'env.new': async (who, { env, locale, timezone }) => {
      if (who.environments !== 'all') {
        throw new MatchaError('NOT_ALLOWED', "This key can't make environments.");
      }
      await this.#parts.environments.create({
        tenant: who.tenant,
        id: env,
        settings: { ...(locale && { locale }), ...(timezone && { timezone }) },
      });
      return {};
    },
    'env.close': async (who, { env }) => {
      await (await this.#live.get(keyOf(who.tenant, env)))?.stop();
      return {};
    },
  };

  async #act(
    who: Principal,
    { env, tab, private: hides = false }: { env: string; tab: string; private?: boolean },
    action: Action,
  ): Promise<OutputOf<'click'>> {
    const runner = await this.#runner(who.tenant, env);
    return changed(await runner.act(tab, action, { private: hides }));
  }

  async #runShortcut(
    who: Principal,
    { env, site, name, inputs, limit }: InputOf<'run'>,
  ): Promise<OutputOf<'run'>> {
    const sheet = await this.#sheet(who.tenant, site);
    const shortcut = sheet && Object.hasOwn(sheet.shortcuts, name) && sheet.shortcuts[name];
    if (!sheet || !shortcut) {
      throw new MatchaError('NOT_FOUND', `There is no shortcut ${name} for ${site}.`, {
        next: `shortcuts ${site}`,
      });
    }
    if (shortcut.kind === 'write') {
      throw new MatchaError('NOT_SUPPORTED', "Shortcuts that change things aren't built yet.");
    }
    checkInputs(shortcut, inputs);
    const runner = await this.#runner(who.tenant, env);
    const next = `open https://${site}`;
    const tried: { way: string; problem: string }[] = [];
    let code: ErrorCode = 'SITE_CHANGED';
    for (const [index, way] of shortcut.ways.entries()) {
      const outcome = await runner.tryWay(sheet, name, index, inputs, limit);
      if (outcome.ok) {
        const { rows, more, notices } = outcome;
        return { rows, more, notices, used: way.via, tried };
      }
      if (outcome.reason === 'signed_out') {
        throw new MatchaError('LOGIN_EXPIRED', outcome.problem, { next });
      }
      // An input that isn't on the page is not the site's fault.
      if (outcome.reason === 'not_found') code = 'NOT_FOUND';
      tried.push({ way: way.via, problem: outcome.problem });
    }
    const reasons = tried.map(({ way, problem }) => `${way}: ${problem}`).join(' ');
    throw new MatchaError(code, `The shortcut did not work. ${reasons}`, { next });
  }

  /** The sheet for a host, with the site's shared rules filled in. */
  async #sheet(tenant: string, host: string): Promise<Sheet | undefined> {
    const { own, shared } = await this.#parts.sheets.find(tenant, host.toLowerCase());
    if (!own) return undefined;
    const signedOut = own.signed_out ?? shared?.signed_out;
    return signedOut ? { ...own, signed_out: signedOut } : own;
  }

  #keep(tenant: string, env: string, secret: Parameters<Vault['put']>[2]): Promise<void> {
    return this.#parts.vault.put(tenant, env, secret, false);
  }

  /**
   * The environment's browser, started if needed. So an agent never has to open anything
   * first, and two agents in one environment share one browser.
   */
  async #runner(tenant: string, env: string): Promise<Runner> {
    const key = keyOf(tenant, env);
    let live = this.#live.get(key);
    if (!live) {
      live = this.#start(tenant, env, () => this.#live.delete(key));
      this.#live.set(key, live);
      live.catch(() => this.#live.delete(key));
    }
    const { runner } = await live;
    this.#restWhenIdle(tenant, env);
    return runner;
  }

  /** Agents forget to clean up. Nothing is lost: the next command brings the tabs back. */
  #restWhenIdle(tenant: string, env: string): void {
    const key = keyOf(tenant, env);
    clearTimeout(this.#idle.get(key));
    const timer = setTimeout(async () => {
      this.#idle.delete(key);
      if (this.#asks.needs(tenant, env)) return this.#restWhenIdle(tenant, env);
      await (await this.#live.get(key))?.stop().catch(() => {});
    }, this.#parts.idleMs ?? IDLE_MS);
    // Timers are plain numbers outside Node.
    if (typeof timer === 'object') timer.unref();
    this.#idle.set(key, timer);
  }

  async #lease(tenant: string, env: string) {
    const { environments } = this.#parts;
    try {
      return await environments.lease(tenant, env);
    } catch (error) {
      if (!(error instanceof MatchaError) || error.code !== 'NOT_FOUND') throw error;
      if (env !== MAIN)
        throw new MatchaError(error.code, error.message, { next: `env new ${env}` });
      await environments.create({ tenant, id: env, settings: {} });
      return environments.lease(tenant, env);
    }
  }

  async #start(tenant: string, env: string, forget: () => void): Promise<Live> {
    const lease = await this.#lease(tenant, env);
    try {
      const runner = await this.#parts.runners.start({
        environment: lease.environment,
        secrets: () => this.#parts.vault.granted(tenant, env),
        keep: (secret) => this.#keep(tenant, env, secret),
      });
      const finished = runner.gone.then(async () => {
        clearTimeout(this.#idle.get(keyOf(tenant, env)));
        await lease.release();
        forget();
      });
      const stop = async () => {
        await runner.stop();
        await finished;
      };
      return { runner, stop };
    } catch (error) {
      await lease.release();
      throw error;
    }
  }
}

/** The first part of a page. */
function start({ lines, ...seen }: Look): OutputOf<'look'> {
  const { text, left_out } = cut(lines, START_OF_PAGE);
  return { ...seen, page: text, left_out };
}

/** A page can change completely. The agent only needs enough to decide if it should look. */
function changed({ lines, added, gone, ...rest }: Change): OutputOf<'click'> {
  if (lines) {
    const { text, left_out } = cut(lines, START_OF_PAGE);
    return { ...rest, page: text, added, gone, left_out };
  }
  return {
    ...rest,
    added: added.slice(0, MOST_ADDED),
    gone: gone.slice(0, MOST_GONE),
    left_out: Math.max(0, added.length - MOST_ADDED) + Math.max(0, gone.length - MOST_GONE),
  };
}

const listShortcuts = (sheet: Sheet | undefined): OutputOf<'shortcuts'>['shortcuts'] =>
  Object.entries(sheet?.shortcuts ?? {}).map(([name, { about, kind, inputs }]) => ({
    name,
    about,
    kind,
    inputs,
  }));

const keyOf = (tenant: string, env: string) => JSON.stringify([tenant, env]);

const mayUse = (who: Principal, env: string) =>
  who.environments === 'all' || who.environments.includes(env);

/** Has every kind of letter that sites like to insist on. */
function strongPassword(length: number): string {
  const kinds = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_!'];
  for (;;) {
    const made = randomId(length, kinds.join(''));
    if (kinds.every((kind) => [...kind].some((letter) => made.includes(letter)))) return made;
  }
}

/** Picks the few safe details for the log. Typed text and inputs stay out of it. */
function describe(name: string, request: unknown, what: string | undefined) {
  const input = (typeof request === 'object' && request !== null ? request : {}) as Record<
    string,
    unknown
  >;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : undefined);
  const known = isOperation(name) ? operations[name].input.shape : {};
  const env = text(input.env) ?? ('env' in known && name !== 'log' ? MAIN : undefined);
  // What comes after the "?" can hold a search, and a long random part can be a way in.
  const url = parseAddress(finishAddress(text(input.url) ?? '', 'http://same-site.invalid'));
  const path = url?.pathname.replace(/\/$/, '').split('/').map(hideRandom).join('/');
  const place = url?.host === 'same-site.invalid' ? path || '/' : url && url.host + path;
  const target = [text(input.tab), text(input.ref), text(what), place, text(input.site)]
    .concat(text(input.name), text(input.secret), text(input.ask))
    .filter(Boolean)
    .join(' ');
  const why = text(input.why);
  return { ...(env && { env }), ...(target && { target }), ...(why && { why }) };
}
