import { type AskInfo, MatchaError } from '@matcha/protocol';
import type { Secret } from './ports.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** No picture asked for in this long means the person has left. */
const AWAY_MS = 30_000;

/** One thing an agent wants from a person. */
export interface Ask {
  id: string;
  /** The hard-to-guess part of the link. */
  token: string;
  tenant: string;
  agent: string;
  env: string;
  kind: AskInfo['kind'];
  about: string;
  /** For help: the tab the person has in front of them. */
  tab?: string | undefined;
  /**
   * For secret: what to save. For show: what to show. For yes: the sites it may be used on
   * from now on, if they agree.
   */
  secret?: Omit<Secret, 'value' | 'code' | 'passkeys'>;
  state: 'waiting' | 'done' | 'no';
  note?: string | undefined;
  madeAt: number;
  /** When the person last showed a sign of life. */
  personAt?: number | undefined;
}

/** Asks live in memory. If Matcha restarts, the agent simply asks again. */
export class Asks {
  readonly #all = new Map<string, Ask>();
  readonly #waiting = new Map<string, Set<() => void>>();

  make(ask: Omit<Ask, 'id' | 'token' | 'state' | 'madeAt'>): Ask {
    for (const [id, { madeAt }] of this.#all) {
      if (Date.now() - madeAt > DAY_MS) this.#all.delete(id);
    }
    const made: Ask = {
      ...ask,
      id: `a${randomId(5)}`,
      token: randomId(24),
      state: 'waiting',
      madeAt: Date.now(),
    };
    this.#all.set(made.id, made);
    return made;
  }

  list(tenant: string): Ask[] {
    return [...this.#all.values()].filter((ask) => ask.tenant === tenant);
  }

  get(tenant: string, id: string): Ask {
    const ask = this.#all.get(id);
    if (ask?.tenant === tenant) return ask;
    throw new MatchaError('NOT_FOUND', `There is no ask ${id}. If Matcha restarted, ask again.`);
  }

  byToken(token: string): Ask {
    const ask = [...this.#all.values()].find((item) => item.token === token);
    if (ask) return ask;
    throw new MatchaError('NOT_FOUND', 'This link does not work any more. Ask for a new one.');
  }

  finish(ask: Ask, state: 'done' | 'no', note: string | undefined): void {
    ask.state = state;
    ask.note = note;
    for (const wake of this.#waiting.get(ask.id) ?? []) wake();
  }

  /** Comes back early when the person finishes. */
  async settled(ask: Ask, ms: number): Promise<void> {
    if (ask.state !== 'waiting' || ms <= 0) return;
    const waiting = this.#waiting.get(ask.id) ?? new Set();
    this.#waiting.set(ask.id, waiting);
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        waiting.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      waiting.add(wake);
    });
  }

  /** What an agent still needs this environment open for, so that a person can help. */
  neededFor(tenant: string, env: string): Ask | undefined {
    return this.list(tenant).find(
      (ask) =>
        ask.env === env &&
        ask.kind === 'help' &&
        ask.state === 'waiting' &&
        Date.now() - ask.madeAt < DAY_MS,
    );
  }

  needs(tenant: string, env: string): boolean {
    return this.neededFor(tenant, env) !== undefined;
  }

  /** The person always goes first: while they use a tab, the agent waits. */
  holds(tenant: string, env: string, tab: string): Ask | undefined {
    return this.list(tenant).find(
      (ask) => ask.env === env && ask.tab === tab && ask.kind === 'help' && isHelping(ask),
    );
  }
}

const isHelping = (ask: Ask) =>
  ask.state === 'waiting' && Date.now() - (ask.personAt ?? 0) < AWAY_MS;

export const infoOf = (ask: Ask): AskInfo => ({
  ask: ask.id,
  env: ask.env,
  kind: ask.kind,
  about: ask.about,
  state: isHelping(ask) ? 'helping' : ask.state,
});

const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Letters picked by the system's secure random source, each one equally likely. */
export function randomId(length: number, from = letters): string {
  let made = '';
  while (made.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 256 - (256 % from.length) && made.length < length)
        made += from[byte % from.length];
    }
  }
  return made;
}
