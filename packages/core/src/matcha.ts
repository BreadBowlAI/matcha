import {
  type InputOf,
  isOperation,
  MatchaError,
  type OperationName,
  type OutputOf,
  operations,
  parseAddress,
  type RequestOf,
} from '@matcha/protocol';
import { checkInputs, type Sheet } from '@matcha/shortcuts';
import type {
  EnvironmentStore,
  Principal,
  Runner,
  RunnerHost,
  SheetSource,
  Timeline,
  Vault,
} from './ports.ts';

export interface Parts {
  environments: EnvironmentStore;
  runners: RunnerHost;
  vault: Vault;
  sheets: SheetSource;
  timeline: Timeline;
}

interface Live {
  runner: Runner;
  /** Saves, closes the browser, and frees the lock. */
  stop(): Promise<void>;
}

type Handlers = {
  [N in OperationName]: (who: Principal, input: InputOf<N>) => Promise<OutputOf<N>>;
};

/** The gateway: who may do what, which way to try, and what gets logged. */
export class Matcha {
  readonly #parts: Parts;
  readonly #live = new Map<string, Promise<Live>>();

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  /** The one way in. HTTP, MCP and tests all come through here. */
  async call<N extends OperationName>(
    who: Principal,
    name: N,
    request: RequestOf<N>,
  ): Promise<OutputOf<N>>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown> {
    const started = Date.now();
    let result = 'ok';
    try {
      return await this.#run(who, name, request);
    } catch (error) {
      const known = error instanceof MatchaError;
      result = known ? error.code : 'INTERNAL';
      if (known) throw error;
      throw new MatchaError('INTERNAL', 'Something went wrong inside Matcha.', { cause: error });
    } finally {
      await this.#parts.timeline.add({
        at: new Date(started).toISOString(),
        tenant: who.tenant,
        agent: who.agent,
        call: isOperation(name) ? name : 'unknown',
        ...describe(request),
        result,
        ms: Date.now() - started,
      });
    }
  }

  /** Saves and closes every open environment. */
  async close(): Promise<void> {
    const live = [...this.#live.values()];
    await Promise.allSettled(live.map(async (one) => (await one).stop()));
  }

  async #run(who: Principal, name: string, request: unknown): Promise<unknown> {
    if (!isOperation(name)) throw new MatchaError('NOT_FOUND', `There is no call named ${name}.`);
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
    if ('env' in parsed.data && !mayUse(who, parsed.data.env)) {
      throw new MatchaError(
        'NOT_ALLOWED',
        `This key can't use the environment ${parsed.data.env}.`,
      );
    }
    const handler = this.#handlers[name] as (who: Principal, input: unknown) => Promise<unknown>;
    return handler(who, parsed.data);
  }

  readonly #handlers: Handlers = {
    'env.list': async (who) => {
      const all = await this.#parts.environments.list(who.tenant);
      return {
        environments: all
          .filter(({ id }) => mayUse(who, id))
          .map(({ id }) => ({ env: id, open: this.#live.has(keyOf(who.tenant, id)) })),
      };
    },
    'env.open': async (who, { env }) => {
      const { runner } = await this.#open(who.tenant, env);
      return { env, tabs: await runner.tabs() };
    },
    'env.close': async (who, { env }) => {
      await (await this.#live.get(keyOf(who.tenant, env)))?.stop();
      return {};
    },
    'tab.open': async (who, { env, url }) => (await this.#runner(who, env)).openTab(url),
    'tab.list': async (who, { env }) => ({ tabs: await (await this.#runner(who, env)).tabs() }),
    'tab.close': async (who, { env, tab }) => {
      await (await this.#runner(who, env)).closeTab(tab);
      return {};
    },
    'tab.go': async (who, { env, tab, url }) => (await this.#runner(who, env)).go(tab, url),
    'tab.observe': async (who, { env, tab, max_chars }) => {
      const seen = await (await this.#runner(who, env)).observe(tab);
      // Cut only after hiding. Cutting first could leave half a secret that nothing matches.
      return { ...seen, page: seen.page.slice(0, max_chars), cut: seen.page.length > max_chars };
    },
    'tab.act': async (who, { env, tab, action }) => (await this.#runner(who, env)).act(tab, action),
    'shortcut.find': async (_who, { site }) => {
      const sheet = await this.#sheet(site);
      return {
        shortcuts: Object.entries(sheet?.shortcuts ?? {}).map(([name, shortcut]) => ({
          site,
          name,
          about: shortcut.about,
          kind: shortcut.kind,
          inputs: shortcut.inputs,
        })),
      };
    },
    'shortcut.run': (who, input) => this.#runShortcut(who, input),
    'vault.list': async (who, { env }) => ({
      secrets: await this.#parts.vault.names(who.tenant, env),
    }),
    'vault.fill': async (who, { env, tab, ref, secret }) => {
      await (await this.#runner(who, env)).fill(tab, ref, secret);
      return { filled: true };
    },
  };

  async #runShortcut(
    who: Principal,
    { env, site, name, inputs, limit }: InputOf<'shortcut.run'>,
  ): Promise<OutputOf<'shortcut.run'>> {
    const sheet = await this.#sheet(site);
    const shortcut = sheet && Object.hasOwn(sheet.shortcuts, name) && sheet.shortcuts[name];
    if (!sheet || !shortcut) {
      throw new MatchaError('NOT_FOUND', `There is no shortcut ${name} for ${site}.`);
    }
    if (shortcut.kind === 'write') {
      throw new MatchaError('NOT_SUPPORTED', "Shortcuts that change things aren't built yet.");
    }
    checkInputs(shortcut, inputs);
    const runner = await this.#runner(who, env);
    const tried: { way: string; problem: string }[] = [];
    for (const [index, way] of shortcut.ways.entries()) {
      const outcome = await runner.tryWay(sheet, name, index, inputs);
      if (outcome.ok) {
        const { rows } = outcome;
        const used = way.via;
        return { status: 'complete', rows: rows.slice(0, limit), total: rows.length, used, tried };
      }
      if (outcome.reason === 'signed_out') throw new MatchaError('LOGIN_EXPIRED', outcome.problem);
      tried.push({ way: way.via, problem: outcome.problem });
    }
    const reasons = tried.map(({ way, problem }) => `${way}: ${problem}`).join(' ');
    throw new MatchaError('SITE_CHANGED', `No way worked. Use the page instead. ${reasons}`);
  }

  /** The sheet for a host, with the site's shared rules filled in. */
  async #sheet(host: string): Promise<Sheet | undefined> {
    const { own, shared } = await this.#parts.sheets.find(host.toLowerCase());
    if (!own) return undefined;
    const signedOut = own.signed_out ?? shared?.signed_out;
    return signedOut ? { ...own, signed_out: signedOut } : own;
  }

  async #runner(who: Principal, env: string): Promise<Runner> {
    const live = await this.#live.get(keyOf(who.tenant, env));
    if (!live) throw new MatchaError('NOT_FOUND', `${env} is not open. Call env.open first.`);
    return live.runner;
  }

  /** Two agents opening the same environment share one browser. */
  #open(tenant: string, env: string): Promise<Live> {
    const key = keyOf(tenant, env);
    const existing = this.#live.get(key);
    if (existing) return existing;
    const starting = this.#start(tenant, env, () => this.#live.delete(key));
    this.#live.set(key, starting);
    starting.catch(() => this.#live.delete(key));
    return starting;
  }

  async #start(tenant: string, env: string, forget: () => void): Promise<Live> {
    const lease = await this.#parts.environments.lease(tenant, env);
    try {
      const runner = await this.#parts.runners.start({
        environment: lease.environment,
        secrets: () => this.#parts.vault.granted(tenant, env),
      });
      const finished = runner.gone.then(async () => {
        await lease.release();
        forget();
      });
      const stop = async () => {
        await runner.close();
        await finished;
      };
      return { runner, stop };
    } catch (error) {
      await lease.release();
      throw error;
    }
  }
}

const keyOf = (tenant: string, env: string) => JSON.stringify([tenant, env]);

const mayUse = (who: Principal, env: string) =>
  who.environments === 'all' || who.environments.includes(env);

/** Picks the few safe details for the log. Typed text and inputs stay out of it. */
function describe(request: unknown): { env?: string; target?: string } {
  const input = (typeof request === 'object' && request !== null ? request : {}) as Record<
    string,
    unknown
  >;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : undefined);
  const env = text(input.env);
  const host = text(input.url) && parseAddress(String(input.url))?.host;
  const target = [text(input.tab), text(input.ref), host, text(input.site), text(input.name)]
    .concat(text(input.secret))
    .filter(Boolean)
    .join(' ');
  return { ...(env && { env }), ...(target && { target }) };
}
