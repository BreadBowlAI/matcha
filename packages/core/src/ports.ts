import type { Action, EnvInfo, LogEvent, RequestInfo, SecretInfo, TabInfo } from '@matcha/protocol';
import type { PagesResult, Sheet } from '@matcha/shortcuts';
import type { ToHide } from './hide.ts';

/**
 * The parts you can swap. See docs/09-building-on-matcha.md.
 * Everything that crosses `Runner` must be plain data that could go over a network.
 */

/** Which agent is calling. Locally the tenant is always "local". */
export interface Principal {
  tenant: string;
  agent: string;
  environments: 'all' | string[];
  may: 'read' | 'act';
}

/** Turns a key into a caller. */
export interface Access {
  authenticate(key: string): Promise<Principal | undefined>;
}

/** Tells a person from an agent. The agent has the link too, so a link alone proves nothing. */
export interface People {
  /** Has this person picked a code yet? */
  known(tenant: string): Promise<boolean>;
  /** Picks the code the first time. Throws when there is one already. */
  choose(tenant: string, code: string): Promise<void>;
  check(tenant: string, code: string): Promise<boolean>;
}

export interface EnvironmentSettings {
  locale?: string | undefined;
  timezone?: string | undefined;
  screen?: { width: number; height: number } | undefined;
}

export interface Environment {
  tenant: string;
  id: string;
  settings: EnvironmentSettings;
  /** Thrown away when its browser closes. */
  temporary?: boolean | undefined;
}

/** Holding this means nobody else may run a browser for the environment. */
export interface Lease {
  environment: Environment;
  release(): Promise<void>;
}

export interface EnvironmentStore {
  list(tenant: string): Promise<Environment[]>;
  /** Throws BAD_INPUT when it is there already. */
  create(environment: Environment): Promise<void>;
  /** Throws ENV_BUSY when someone else holds it, NOT_FOUND when it doesn't exist. */
  lease(tenant: string, id: string): Promise<Lease>;
  /** Everything about it, for good. Throws like `lease` does. */
  delete(tenant: string, id: string): Promise<void>;
}

/** Makes one-time codes, like an authenticator app does. */
export interface CodeSeed {
  /** What sites call the "setup key", in capitals and without spaces. */
  secret: string;
  digits: number;
  /** Seconds until the next code. */
  period: number;
  algorithm: 'SHA-1' | 'SHA-256' | 'SHA-512';
}

export interface Passkey {
  id: string;
  /** The only site it works on. The browser itself makes sure of that. */
  site: string;
  /** The private half, as PKCS#8 in base64. */
  key: string;
  user: string;
  /** How often it was used. Sites notice when this goes down. */
  count: number;
}

/**
 * One account somewhere, with every way to prove it is yours. Or one key for an API.
 * Only a runner, or the person it belongs to, may hold one of these.
 */
export interface Secret extends Omit<SecretInfo, 'has'> {
  /** The password, or the key. */
  value?: string | undefined;
  code?: CodeSeed | undefined;
  passkeys?: Passkey[] | undefined;
  /** The sign-in page that worked last time. */
  page?: string | undefined;
}

/** What an agent may know: everything but the values. */
export const secretInfo = ({ name, kind, sites, username, ...held }: Secret): SecretInfo => ({
  name,
  kind,
  sites,
  ...(username !== undefined && { username }),
  has: [
    ...(held.value ? [kind === 'login' ? ('password' as const) : ('key' as const)] : []),
    ...(held.code ? ['code' as const] : []),
    ...(held.passkeys?.length ? ['passkey' as const] : []),
  ],
});

/**
 * What can't be made again: passwords, code seeds, passkeys and API keys. Each one is kept once,
 * and lists the environments that may use it. So a new password is new everywhere, and an
 * environment can be thrown away without losing one.
 */
export interface Vault {
  /** All of them, safe to show, with who may use them. */
  list(tenant: string): Promise<(SecretInfo & { environments: string[] })[]>;
  /** Real values, for one environment. */
  granted(tenant: string, environment: string): Promise<Secret[]>;
  /** Real values of all of them, only to know what to hide. */
  everything(tenant: string): Promise<Secret[]>;
  /**
   * Keeps a secret, or adds to one: a passkey to a login that only had a password.
   * Throws NEEDS_PERSON when that would change something that is there, unless `replace` is on.
   * Throws NOT_ALLOWED when the name belongs to a secret this environment can't use.
   */
  put(tenant: string, environment: string, secret: Secret, replace?: boolean): Promise<void>;
  /** Lets one more environment use a secret. Throws NOT_FOUND when there is no such secret. */
  share(tenant: string, name: string, environment: string): Promise<void>;
  /** For an environment that is thrown away. Its secrets stay. */
  leave(tenant: string, environment: string): Promise<void>;
  /** Only for the person it belongs to. */
  remove(tenant: string, name: string): Promise<void>;
}

export interface RunnerHost {
  start(options: {
    environment: Environment;
    /** The secrets this environment may use, fresh each time. */
    secrets: () => Promise<Secret[]>;
    /** All that may never show, fresh each time. Also secrets that this environment can't use. */
    toHide: () => Promise<ToHide[]>;
    /** Keeps a new secret, or adds to one: a passkey, or the sign-in page that worked. */
    keep: (secret: Secret) => Promise<void>;
  }): Promise<Runner>;
  /**
   * Fills a new environment with the logins and site data of one that is running, or only
   * those of some sites. Cookies are as good as passwords, so they go straight from one to the
   * other and never through the gateway. Gives back what could not be copied.
   */
  copy(from: Runner, to: Environment, sites?: string[]): Promise<{ notices: string[] }>;
}

export interface Look extends TabInfo {
  /** One entry per line, already tidied. */
  lines: string[];
  hidden: string[];
  notices: string[];
}

/** What an action did. `lines` is the page itself, when it is a new one. */
export interface Change extends TabInfo {
  lines?: string[];
  added: string[];
  gone: string[];
  hidden: string[];
  notices: string[];
  /** What was used, like: button "Buy". For the log. */
  what?: string | undefined;
}

/** How far signing in got. */
export interface SignedIn extends Look {
  signed_in: boolean;
  did: string[];
  problem?: string | undefined;
  next?: string | undefined;
}

/** A question for an API. Everything but the body may hold `[secret: name]`. */
export interface WebRequest {
  url: string;
  method: string;
  /** Like "Accept: application/json". */
  headers: string[];
  body?: string | undefined;
}

export interface WebAnswer {
  status: number;
  type: string;
  headers: Record<string, string>;
  body: string;
}

/** What a person does with their mouse and keyboard. Places are in the picture's own pixels. */
export type Hand =
  | { do: 'click'; x: number; y: number }
  | { do: 'scroll'; x: number; y: number; by: number }
  | { do: 'text'; text: string }
  | { do: 'key'; key: string };

export interface Picture {
  /** A JPEG, in base64. */
  data: string;
  width: number;
  height: number;
}

/**
 * One live browser. Every answer AND every error must have secrets hidden already.
 * Use `sealed` to do that in one place. Only `picture` is raw, because only a person sees it.
 */
export interface Runner {
  tabs(): Promise<TabInfo[]>;
  open(url: string): Promise<Look>;
  go(tab: string, url: string): Promise<Look>;
  back(tab: string): Promise<Look>;
  close(tab: string): Promise<void>;
  look(tab: string): Promise<Look>;
  wait(tab: string, text: string, ms: number): Promise<TabInfo & { found: boolean }>;
  /**
   * `private` hides random-looking text on this page until a secret is saved. `passkey` names the
   * login that answers if the page asks for one. Without it, a page that asks just waits.
   */
  act(
    tab: string,
    action: Action,
    more?: { private?: boolean; passkey?: string | undefined },
  ): Promise<Change>;
  /** Must check the secret's allowed sites against the page AND the field's frame. */
  fill(
    tab: string,
    ref: string,
    secret: string,
    more?: { user?: string | undefined; enter?: boolean; code?: boolean },
  ): Promise<Change>;
  /** Does all of `fill` and more, on as many pages as it takes. Same checks. */
  signIn(secret: string, tab?: string): Promise<SignedIn>;
  /** Reads a secret off the page and keeps it. Only its length comes back. */
  save(
    tab: string,
    ref: string,
    as: { name: string; as: 'key' | 'password' | 'code'; username?: string | undefined },
  ): Promise<SecretInfo & { letters: number }>;
  /** Must check a secret's allowed sites against the address, and follow no one elsewhere. */
  request(wanted: WebRequest): Promise<WebAnswer>;
  /** What websites keep in this environment. Never the values. */
  sites(): Promise<EnvInfo['sites']>;
  html(tab: string, ref: string): Promise<{ inside: string[]; html: string }>;
  requests(tab: string): Promise<RequestInfo[]>;
  body(tab: string, request: string): Promise<string>;
  /** Tries one way of a shortcut, without touching the agent's tabs. */
  tryWay(
    sheet: Sheet,
    shortcut: string,
    way: number,
    inputs: Record<string, string>,
    limit: number,
  ): Promise<PagesResult>;
  /** For a person only. Secrets are NOT hidden in it. */
  picture(tab: string): Promise<Picture>;
  hand(tab: string, input: Hand): Promise<void>;
  /** Saves everything and stops the browser. Safe to call twice. */
  stop(): Promise<void>;
  /** Settles when the browser is gone, for any reason. */
  readonly gone: Promise<void>;
}

/** A program an agent started, and the environment whose keys it may use. */
export interface Program {
  tenant: string;
  agent: string;
  env: string;
}

/**
 * Carries what programs send, and puts keys in on the way to their own sites. The programs only
 * ever have `[secret: name]`.
 */
export interface Courier {
  /** The pass opens the door for this one program. The certificate is what it has to trust. */
  admit(program: Program): Promise<{ pass: string; certificate: string }>;
}

export interface SheetSource {
  /** Sheets for a host: its own first, then the shared one for the site. */
  find(tenant: string, host: string): Promise<{ own?: Sheet; shared?: Sheet }>;
  /** Keeps an agent's own sheet. It wins over any other for the same host. */
  save(tenant: string, sheet: Sheet): Promise<void>;
}

/** One line in the log. Never holds typed text, inputs, secrets, or more of a page than a button's name. */
export interface TimelineEvent extends LogEvent {
  tenant: string;
}

export interface Timeline {
  /** Must not throw: a full disk should not make a finished action look failed. */
  add(event: TimelineEvent): Promise<void>;
  /** The newest events, oldest first. Leaves out environments that are not asked for. */
  last(tenant: string, environments: 'all' | string[], count: number): Promise<LogEvent[]>;
}
