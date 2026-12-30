import { MAIN, MatchaError, key as pressable, staysOn, type TabInfo } from '@matcha/protocol';
import { type Ask, type Asks, infoOf, randomId } from './asks.ts';
import { codeAt, readSeed } from './codes.ts';
import { readExport, tagsFrom, writeExport } from './csv.ts';
import type {
  DeskItem,
  Environment,
  Hand,
  ItemDraft,
  OpenDesk,
  Picture,
  Proof,
  Runner,
  Secret,
  Vault,
  VaultDesk,
} from './ports.ts';

const TRIES = 5;
const LOCKED_MS = 5 * 60_000;
/** Someone who does nothing for this long gives their password again. */
const AWAY_MS = 15 * 60_000;

/** What the page behind an ask shows. */
export interface Situation {
  about: string;
  agent: string;
  env: string;
  kind: Ask['kind'];
  state: string;
  tab?: string | undefined;
  tabs: TabInfo[];
  /** For help: it is in a window on the computer that Matcha runs on. */
  in_window?: boolean | undefined;
  secret?: Ask['secret'];
  /** For secret: where the one with that name is used now, when this is for another site. */
  instead_of?: string[] | undefined;
  /** What this environment may use never goes in a file. */
  only_me?: boolean | undefined;
  /** For unlock: the only-me secrets, to pick what this environment may use. */
  items: DeskItem[];
}

/** A secret, for the person it belongs to. */
export interface Shown extends DeskItem {
  value?: string | undefined;
  /** The code of this moment. */
  code?: string | undefined;
  passkeys: number;
  note?: string | undefined;
  past: { value: string; until: string }[];
}

/** What a person types. Codes come as the text that a site shows. */
export interface Typed extends Omit<ItemDraft, 'code'> {
  /** Empty means no change. */
  code?: string | undefined;
  no_code?: boolean | undefined;
}

interface Options {
  asks: Asks;
  desk: VaultDesk;
  vault: Vault;
  environments: (tenant: string) => Promise<Environment[]>;
  runner: (tenant: string, env: string) => Promise<Runner>;
  isLent: (tenant: string, env: string) => Promise<boolean>;
  /** `left` is called when they close it. False where there is no screen. */
  lend: (
    ...to: [tenant: string, env: string, tab: string | undefined, left: () => void]
  ) => Promise<boolean>;
  takeBack: (tenant: string, env: string) => Promise<void>;
  /** Lets one environment in. `open` opens the only-me vault for it. */
  unlock: (tenant: string, env: string, open: () => Promise<void>) => Promise<void>;
  lock: (tenant: string) => Promise<void>;
  log: (tenant: string, call: string, target: string, env?: string) => Promise<void>;
}

export const noPassword = () =>
  new MatchaError(
    'NEEDS_PERSON',
    'Nobody has picked the password of the vault yet. Its person does that on the machine that Matcha runs on, by typing: matcha password',
  );

/** Someone who gave the right password. */
interface Visit {
  tenant: string;
  desk: OpenDesk;
  leave: ReturnType<typeof setTimeout>;
}

/**
 * The person's side: an ask's link, and their vault. A link alone is not enough, because the
 * agent has it too, and these pages show secrets. So the person also gives their password.
 */
export class PersonDoor {
  readonly #options: Options;
  /** Given out after the right password. */
  readonly #visits = new Map<string, Visit>();
  readonly #tries = new Map<string, { count: number; at: number }>();
  /** What the link says that lets someone pick the first password, for as long as there is none. */
  readonly #first = new Map<string, string>();

  constructor(options: Options) {
    this.#options = options;
  }

  /** Whose link it is. */
  tenantOf(token: string): string {
    return this.#options.asks.byToken(token).tenant;
  }

  async hello(tenant: string): Promise<{ known: boolean }> {
    return { known: await this.#options.desk.known(tenant) };
  }

  /** For the link of someone who has no password yet. Undefined when they have one. */
  async first(tenant: string): Promise<string | undefined> {
    if (await this.#options.desk.known(tenant)) return undefined;
    const first = this.#first.get(tenant) ?? randomId(32);
    this.#first.set(tenant, first);
    return first;
  }

  /**
   * The first time, this picks the password, and gives a recovery code to write down. Whoever does
   * that owns the vault, so it takes `first`, and not only an address that anyone can guess.
   */
  async enter(
    tenant: string,
    password: string,
    first?: string,
  ): Promise<{ pass: string; recovery?: string }> {
    const { desk } = this.#options;
    let chosen: { recovery: string } | undefined;
    if (!(await desk.known(tenant))) {
      if (!first || first !== this.#first.get(tenant)) throw noPassword();
      // One that is too short is refused here. Then they try again, with the same link.
      chosen = await desk.choose(tenant, password);
      this.#first.delete(tenant);
    }
    // Someone who just picked it is not guessing, and must get to see the recovery code.
    const opened = () => desk.open(tenant, { password });
    const open = chosen ? await opened() : await this.#guarded(tenant, opened);
    if (!open) throw new MatchaError('NOT_ALLOWED', 'That is not the password.');
    const pass = randomId(32);
    this.#visits.set(pass, { tenant, desk: open, leave: this.#leaveLater(pass) });
    await this.#options.log(tenant, 'gave their password', '');
    return { pass, ...chosen };
  }

  /** A new password, from the old one or from the recovery code. */
  async setPassword(tenant: string, proof: Proof, password: string): Promise<void> {
    const { desk, log } = this.#options;
    const isDone = await this.#guarded(tenant, () => desk.setPassword(tenant, proof, password));
    if (!isDone) {
      const what = 'password' in proof ? 'password' : 'recovery code';
      throw new MatchaError('NOT_ALLOWED', `That is not the ${what}.`);
    }
    this.#sendAway(tenant);
    await log(tenant, 'changed their password', '');
  }

  async renew(tenant: string, password: string): Promise<{ recovery: string }> {
    const { desk, lock, log } = this.#options;
    const made = await this.#guarded(tenant, () => desk.renew(tenant, password));
    if (!made) throw new MatchaError('NOT_ALLOWED', 'That is not the password.');
    this.#sendAway(tenant);
    await lock(tenant);
    await log(tenant, 'made a new recovery code', '');
    return made;
  }

  // Their vault

  async items(pass: string) {
    const { tenant, desk } = this.#visit(pass);
    const environments = await this.#options.environments(tenant);
    return {
      items: await desk.items(),
      environments: environments.map(({ id, only_me = false }) => ({ env: id, only_me })),
      open: (await this.#options.vault.onlyMe(tenant)) === 'open',
    };
  }

  async item(pass: string, id: string): Promise<Shown> {
    const { tenant, desk } = this.#visit(pass);
    return this.#show(tenant, desk, id);
  }

  async save(pass: string, { code, no_code, tags, ...typed }: Typed): Promise<void> {
    const { tenant, desk } = this.#visit(pass);
    const all = await this.#options.environments(tenant);
    const fits = (env: string) =>
      !typed.only_me || all.some(({ id, only_me }) => id === env && only_me);
    const draft: ItemDraft = {
      ...typed,
      tags: tagsFrom(tags ?? []),
      // Moved to only-me, it leaves the environments that are always open.
      environments: typed.environments.filter(fits),
      code: no_code ? 'none' : code ? readSeed(code) : undefined,
    };
    await desk.save([draft]);
    await this.#log(tenant, typed.id ? 'changed a secret' : 'added a secret', typed);
  }

  async remove(pass: string, id: string): Promise<void> {
    const { tenant, desk } = this.#visit(pass);
    const found = (await desk.items()).find((item) => item.id === id);
    if (!found) return;
    await desk.remove(id);
    await this.#log(tenant, 'deleted a secret', found);
  }

  /** Logins from another password manager. */
  async importLogins(pass: string, text: string, only_me: boolean) {
    const { tenant, desk } = this.#visit(pass);
    const where = { only_me, environments: only_me ? [] : [MAIN] };
    const { drafts, left_out } = readExport(text, await desk.items(), where);
    await desk.save(drafts);
    await this.#options.log(tenant, 'imported secrets', `${drafts.length}`);
    return { count: drafts.length, left_out };
  }

  /**
   * For another password manager: everything, or what has one of these tags. It takes the password once
   * more, because the page may be open on a computer that someone walked away from.
   */
  async exportLogins(pass: string, password: string, tags?: string[]) {
    const { tenant } = this.#visit(pass);
    const open = await this.#guarded(tenant, () => this.#options.desk.open(tenant, { password }));
    if (!open) throw new MatchaError('NOT_ALLOWED', 'That is not the password.');
    const all = await Promise.all((await open.items()).map(({ id }) => open.item(id)));
    const made = writeExport(
      all.filter((item) => item !== undefined),
      tags,
    );
    if (made.count === 0) {
      throw new MatchaError('BAD_INPUT', 'There is nothing here that can go in a file.');
    }
    await this.#options.log(tenant, 'exported secrets', `${made.count}`);
    return made;
  }

  /** For agents, and for this person too. */
  async lock(pass: string): Promise<void> {
    const { tenant } = this.#visit(pass);
    this.#sendAway(tenant);
    await this.#options.lock(tenant);
    await this.#options.log(tenant, 'locked the vault', '');
  }

  // What an agent asked

  async see(token: string, pass: string): Promise<Situation> {
    const { ask, desk } = this.#open(token, pass);
    const isHelp = ask.kind === 'help';
    const isAway = isHelp && (await this.#options.isLent(ask.tenant, ask.env));
    const tabs = isHelp && !isAway ? await (await this.#runner(ask)).tabs() : [];
    if (ask.tab && !isAway && !tabs.some(({ tab }) => tab === ask.tab)) ask.tab = tabs.at(-1)?.tab;
    const items = ['unlock', 'secret'].includes(ask.kind) ? await desk.items() : [];
    const { about, agent, env, kind, tab, secret } = ask;
    const old = kind === 'secret' && items.find(({ name }) => name === secret?.name);
    const isMoved = old && secret && !staysOn(old.sites, secret.sites);
    const place = (await this.#options.environments(ask.tenant)).find(({ id }) => id === env);
    return {
      ...{ about, agent, env, kind, state: infoOf(ask).state, tab, tabs, secret },
      ...(isAway && { in_window: true }),
      ...(isMoved && { instead_of: old.sites }),
      ...(place?.only_me && { only_me: true }),
      items: kind === 'unlock' ? items.filter(({ only_me }) => only_me) : [],
    };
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

  /**
   * Opens the tab on the screen of this machine, for whoever sits there. Closing that window means that they
   * are done. Some sites refuse a browser that a program drives, also when a person sits in front of it, so
   * this is one that nobody drives. It asks for no password, because it shows none.
   */
  async openWindow(ask: Ask): Promise<boolean> {
    const { tenant, env, tab } = ask;
    const left = () => {
      if (ask.state === 'waiting') void this.#finish(ask, 'done').catch(() => {});
    };
    // When it doesn't open, there is still the link.
    const isOpen = await this.#options.lend(tenant, env, tab, left).catch(() => false);
    if (isOpen) await this.#options.log(tenant, 'got a window', tab ?? '', env);
    return isOpen;
  }

  /** For someone who is not at that machine after all. */
  async comeHere(token: string, pass: string): Promise<void> {
    const { tenant, env } = this.#help(token, pass);
    await this.#options.takeBack(tenant, env);
  }

  /** It goes straight to the vault. The agent only learns that it is there. */
  async giveSecret(
    token: string,
    pass: string,
    given: { value?: string | undefined; username?: string | undefined; code?: string | undefined },
  ): Promise<void> {
    const { ask, desk } = this.#open(token, pass);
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
    await desk.put(await this.#placeOf(ask), secret);
    await this.#finish(ask, 'done');
  }

  /** Nobody gets locked out of their own things: what an agent made is still theirs to see. */
  async showSecret(token: string, pass: string): Promise<Shown> {
    const { ask, desk } = this.#asked(token, pass);
    return this.#show(ask.tenant, desk, (await this.#itemOf(ask, desk)).id);
  }

  async deleteSecret(token: string, pass: string): Promise<void> {
    const { ask, desk } = this.#asked(token, pass);
    await desk.remove((await this.#itemOf(ask, desk)).id);
    await this.#finish(ask, 'done', 'I deleted it.');
  }

  /** The environment that asked may use exactly these, until the vault is locked again. */
  async unlock(token: string, pass: string, ids: string[]): Promise<void> {
    const { ask, desk } = this.#open(token, pass);
    if (ask.kind !== 'unlock') {
      throw new MatchaError('BAD_INPUT', 'Nobody asked to unlock anything here.');
    }
    await this.#options.unlock(ask.tenant, ask.env, () => desk.unlock(ask.env, ids));
    await this.#finish(ask, 'done');
  }

  async finish(token: string, pass: string, state: 'done' | 'no', note?: string): Promise<void> {
    const { ask, desk } = this.#open(token, pass);
    if (state === 'done' && ask.kind === 'unlock') {
      throw new MatchaError('BAD_INPUT', 'Say what it may use.');
    }
    if (state === 'done' && ask.kind === 'yes' && ask.secret) {
      const { id, sites } = await this.#itemOf(ask, desk);
      const more = [...new Set([...sites, ...ask.secret.sites])];
      const item = await desk.item(id);
      // No code means that the one it has stays.
      if (item) await desk.save([{ ...item, code: undefined, sites: more }]);
    }
    await this.#finish(ask, state, note);
  }

  async #finish(ask: Ask, state: 'done' | 'no', note?: string): Promise<void> {
    // Before the agent hears of it. If this fails, its next command says why.
    if (ask.kind === 'help') {
      await this.#options.takeBack(ask.tenant, ask.env).catch(() => {});
    }
    this.#options.asks.finish(ask, state, note?.trim().slice(0, 1000) || undefined);
    const { log } = this.#options;
    await log(ask.tenant, state === 'done' ? 'finished' : 'said no', ask.id, ask.env);
  }

  async #show(tenant: string, desk: OpenDesk, id: string): Promise<Shown> {
    const found = await desk.item(id);
    const info = (await desk.items()).find((item) => item.id === id);
    if (!found || !info) throw new MatchaError('NOT_FOUND', 'That secret is gone.');
    await this.#log(tenant, 'saw a secret', info);
    const { value, code, passkeys = [], note, past } = found;
    return {
      ...info,
      ...{ value, note, past, passkeys: passkeys.length },
      code: code && (await codeAt(code, Date.now())),
    };
  }

  /** Agents read the log too, so it doesn't name what is only for the person. */
  #log(tenant: string, call: string, { name, only_me }: Pick<DeskItem, 'name' | 'only_me'>) {
    return this.#options.log(tenant, call, only_me ? '(only me)' : name);
  }

  async #itemOf({ secret, env }: Ask, desk: OpenDesk): Promise<DeskItem> {
    const found = (await desk.items()).find(({ name }) => name === secret?.name);
    if (found?.environments.includes(env)) return found;
    throw new MatchaError('NOT_FOUND', 'That secret is gone.');
  }

  async #placeOf({ tenant, env }: Ask): Promise<Pick<Environment, 'id' | 'only_me'>> {
    const all = await this.#options.environments(tenant);
    return all.find(({ id }) => id === env) ?? { id: env };
  }

  #visit(pass: string): Visit {
    const visit = this.#visits.get(pass);
    if (!visit) throw new MatchaError('LOCKED', 'Give your password first.');
    clearTimeout(visit.leave);
    visit.leave = this.#leaveLater(pass);
    return visit;
  }

  #open(token: string, pass: string): { ask: Ask; desk: OpenDesk } {
    const ask = this.#options.asks.byToken(token);
    const { tenant, desk } = this.#visit(pass);
    if (tenant !== ask.tenant) throw new MatchaError('NOT_ALLOWED', 'That is not for you.');
    if (ask.state !== 'waiting') throw new MatchaError('NOT_FOUND', 'This one is finished.');
    ask.personAt = Date.now();
    return { ask, desk };
  }

  #asked(token: string, pass: string) {
    const open = this.#open(token, pass);
    if (open.ask.kind === 'show') return open;
    throw new MatchaError('NOT_ALLOWED', 'There is no secret to see here.');
  }

  #help(token: string, pass: string): Ask {
    const { ask } = this.#open(token, pass);
    // Asking for a yes, or for a secret, must not open a window on the browser.
    if (ask.kind !== 'help') throw new MatchaError('NOT_ALLOWED', 'There is no tab to see here.');
    return ask;
  }

  #runner(ask: Ask): Promise<Runner> {
    return this.#options.runner(ask.tenant, ask.env);
  }

  /** Counted before the check, so many guesses at the same moment don't get past. */
  async #guarded<T>(tenant: string, check: () => Promise<T | undefined>): Promise<T | undefined> {
    const last = this.#tries.get(tenant);
    const recent = last && Date.now() - last.at < LOCKED_MS ? last.count : 0;
    if (recent >= TRIES) {
      throw new MatchaError('NOT_ALLOWED', 'Too many wrong tries. Wait five minutes.');
    }
    this.#tries.set(tenant, { count: recent + 1, at: Date.now() });
    const made = await check();
    if (made) this.#tries.delete(tenant);
    return made;
  }

  #sendAway(tenant: string): void {
    for (const [pass, visit] of this.#visits) {
      if (visit.tenant !== tenant) continue;
      clearTimeout(visit.leave);
      this.#visits.delete(pass);
    }
  }

  #leaveLater(pass: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.#visits.delete(pass), AWAY_MS);
    // Timers are plain numbers outside Node.
    if (typeof timer === 'object') timer.unref();
    return timer;
  }
}
