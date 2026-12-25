import type { Action, LogEvent, RequestInfo, SecretInfo, TabInfo } from '@matcha/protocol';
import type { PagesResult, Sheet } from '@matcha/shortcuts';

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
}

/** A secret with its real value. Only a runner may hold one of these. */
export interface Secret extends SecretInfo {
  value: string;
}

/** Secrets belong to one environment, like everything else about an identity. */
export interface Vault {
  /** Safe to show an agent. */
  names(tenant: string, environment: string): Promise<SecretInfo[]>;
  /** Real values. Only ever passed to a runner. */
  granted(tenant: string, environment: string): Promise<Secret[]>;
  /** Throws NEEDS_PERSON when the name is taken, unless `replace` is on. */
  put(tenant: string, environment: string, secret: Secret, replace: boolean): Promise<void>;
}

export interface RunnerHost {
  start(options: {
    environment: Environment;
    /** The secrets this environment may use, fresh each time. */
    secrets: () => Promise<Secret[]>;
    /** Keeps a new secret the runner read off a page. */
    keep: (secret: Secret) => Promise<void>;
  }): Promise<Runner>;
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
  /** `private` hides random-looking text on this page until a secret is saved. */
  act(tab: string, action: Action, more?: { private?: boolean }): Promise<Change>;
  /** Must check the secret's allowed sites against the page AND the field's frame. */
  fill(
    tab: string,
    ref: string,
    secret: string,
    more?: { user?: string | undefined; enter?: boolean },
  ): Promise<Change>;
  /** Reads a secret off the page and keeps it. Only its length comes back. */
  save(
    tab: string,
    ref: string,
    as: Omit<SecretInfo, 'sites'>,
  ): Promise<SecretInfo & { letters: number }>;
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
