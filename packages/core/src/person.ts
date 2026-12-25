import { MatchaError, key as pressable, type TabInfo } from '@matcha/protocol';
import { type Ask, type Asks, infoOf, randomId } from './asks.ts';
import { codeAt, readSeed } from './codes.ts';
import type { Hand, People, Picture, Runner, Secret, Vault } from './ports.ts';

const TRIES = 5;
const LOCKED_MS = 5 * 60_000;

/** What the person's page shows. */
export interface Situation {
  about: string;
  agent: string;
  env: string;
  kind: Ask['kind'];
  state: string;
  tab?: string | undefined;
  tabs: TabInfo[];
  secret?: Ask['secret'];
}

/** A secret, for the person it belongs to. */
export interface Shown {
  username?: string | undefined;
  value?: string | undefined;
  /** The code of this moment. */
  code?: string | undefined;
  passkeys: number;
}

interface Options {
  asks: Asks;
  people: People;
  vault: Vault;
  runner: (tenant: string, env: string) => Promise<Runner>;
  log: (ask: Ask, call: string) => Promise<void>;
}

/**
 * What a person can do with an ask's link. The link alone is not enough, because the agent
 * has it too, and this page shows secrets. So the person also gives a code only they know.
 */
export class PersonDoor {
  readonly #options: Options;
  /** Given out after the right code. Each one opens a single ask. */
  readonly #passes = new Map<string, string>();
  readonly #tries = new Map<string, { count: number; at: number }>();

  constructor(options: Options) {
    this.#options = options;
  }

  async hello(token: string): Promise<{ known: boolean }> {
    return { known: await this.#options.people.known(this.#options.asks.byToken(token).tenant) };
  }

  async enter(token: string, code: string): Promise<{ pass: string }> {
    const { asks, people, log } = this.#options;
    const ask = asks.byToken(token);
    if (!(await people.known(ask.tenant))) {
      await people.choose(ask.tenant, code);
    } else {
      // Counted before the check, so many guesses at the same moment don't get past.
      const last = this.#tries.get(ask.tenant);
      const recent = last && Date.now() - last.at < LOCKED_MS ? last.count : 0;
      if (recent >= TRIES) {
        throw new MatchaError('NOT_ALLOWED', 'Too many wrong codes. Wait five minutes.');
      }
      this.#tries.set(ask.tenant, { count: recent + 1, at: Date.now() });
      if (!(await people.check(ask.tenant, code))) {
        throw new MatchaError('NOT_ALLOWED', 'That is not the code.');
      }
    }
    this.#tries.delete(ask.tenant);
    const pass = randomId(32);
    this.#passes.set(pass, ask.id);
    ask.personAt = Date.now();
    await log(ask, 'opened the link');
    return { pass };
  }

  async see(token: string, pass: string): Promise<Situation> {
    const ask = this.#open(token, pass);
    const tabs = ask.kind === 'help' ? await (await this.#runner(ask)).tabs() : [];
    if (ask.tab && !tabs.some(({ tab }) => tab === ask.tab)) ask.tab = tabs.at(-1)?.tab;
    const { about, agent, env, kind, tab, secret } = ask;
    return { about, agent, env, kind, state: infoOf(ask).state, tab, tabs, secret };
  }

  /** Also says which tab the person is on, so the agent keeps off it. */
  async picture(token: string, pass: string, tab: string): Promise<Picture> {
    const ask = this.#help(token, pass);
    ask.tab = tab;
    return (await this.#runner(ask)).picture(tab);
  }

  async hand(token: string, pass: string, tab: string, input: Hand): Promise<void> {
    const ask = this.#help(token, pass);
    ask.tab = tab;
    if (input.do === 'key' && !pressable.safeParse(input.key).success) {
      throw new MatchaError('BAD_INPUT', 'That key does not work here.');
    }
    await (await this.#runner(ask)).hand(tab, input);
  }

  /** It goes straight to the vault. The agent only learns that it is there. */
  async giveSecret(
    token: string,
    pass: string,
    given: { value?: string | undefined; username?: string | undefined; code?: string | undefined },
  ): Promise<void> {
    const ask = this.#open(token, pass);
    if (ask.kind !== 'secret' || !ask.secret) {
      throw new MatchaError('BAD_INPUT', 'Nobody asked for a secret here.');
    }
    const { value, username, code } = given;
    if (!value && !code) throw new MatchaError('BAD_INPUT', 'Fill in at least one of the two.');
    const secret: Secret = {
      ...ask.secret,
      ...(username && { username }),
      ...(value && { value }),
      ...(code && { code: readSeed(code) }),
    };
    await this.#options.vault.put(ask.tenant, ask.env, secret, true);
    await this.finish(token, pass, 'done');
  }

  /** Nobody gets locked out of their own things: what an agent made is still theirs to see. */
  async showSecret(token: string, pass: string): Promise<Shown> {
    const ask = this.#show(token, pass);
    const all = await this.#options.vault.granted(ask.tenant, ask.env);
    const secret = all.find(({ name }) => name === ask.secret?.name);
    if (!secret) throw new MatchaError('NOT_FOUND', 'That secret is gone.');
    await this.#options.log(ask, 'saw the secret');
    const { username, value, code, passkeys = [] } = secret;
    return {
      username,
      value,
      code: code && (await codeAt(code, Date.now())),
      passkeys: passkeys.length,
    };
  }

  async deleteSecret(token: string, pass: string): Promise<void> {
    const ask = this.#show(token, pass);
    await this.#options.vault.remove(ask.tenant, ask.secret?.name ?? '');
    await this.finish(token, pass, 'done', 'I deleted it.');
  }

  async finish(token: string, pass: string, state: 'done' | 'no', note?: string): Promise<void> {
    const ask = this.#open(token, pass);
    const { vault } = this.#options;
    if (state === 'done' && ask.kind === 'yes' && ask.secret) {
      const all = await vault.granted(ask.tenant, ask.env);
      const old = all.find(({ name }) => name === ask.secret?.name);
      if (!old) throw new MatchaError('NOT_FOUND', 'That secret is gone.');
      const sites = [...new Set([...old.sites, ...ask.secret.sites])];
      const { name, kind } = old;
      await vault.put(ask.tenant, ask.env, { name, kind, sites }, true);
    }
    this.#options.asks.finish(ask, state, note?.trim().slice(0, 1000) || undefined);
    await this.#options.log(ask, state === 'done' ? 'finished' : 'said no');
  }

  #open(token: string, pass: string): Ask {
    const ask = this.#options.asks.byToken(token);
    if (this.#passes.get(pass) !== ask.id) {
      throw new MatchaError('NOT_ALLOWED', 'Give your code first.');
    }
    if (ask.state !== 'waiting') throw new MatchaError('NOT_FOUND', 'This one is finished.');
    ask.personAt = Date.now();
    return ask;
  }

  #show(token: string, pass: string): Ask {
    const ask = this.#open(token, pass);
    if (ask.kind !== 'show')
      throw new MatchaError('NOT_ALLOWED', 'There is no secret to see here.');
    return ask;
  }

  #help(token: string, pass: string): Ask {
    const ask = this.#open(token, pass);
    // Asking for a yes, or for a secret, must not open a window on the browser.
    if (ask.kind !== 'help') throw new MatchaError('NOT_ALLOWED', 'There is no tab to see here.');
    return ask;
  }

  #runner(ask: Ask): Promise<Runner> {
    return this.#options.runner(ask.tenant, ask.env);
  }
}
