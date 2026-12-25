import type { Action, Observation, Row, SecretInfo, TabInfo } from '@matcha/protocol';
import type { Sheet } from '@matcha/shortcuts';

/**
 * The parts you can swap. See docs/09-building-on-matcha.md.
 * Everything that crosses `Runner` must be plain data that could go over a network.
 */

/** Who is calling. Locally the tenant is always "local". */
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
  create(environment: Environment): Promise<void>;
  /** Throws ENV_BUSY when someone else holds it, NOT_FOUND when it doesn't exist. */
  lease(tenant: string, id: string): Promise<Lease>;
}

/** A secret with its real value. Only a runner may hold one of these. */
export interface Secret extends SecretInfo {
  value: string;
}

export interface Vault {
  /** Safe to show an agent. */
  names(tenant: string, environment: string): Promise<SecretInfo[]>;
  /** Real values. Only ever passed to a runner. */
  granted(tenant: string, environment: string): Promise<Secret[]>;
}

export interface RunnerHost {
  start(options: {
    environment: Environment;
    /** The secrets this environment may use, fresh each time. */
    secrets: () => Promise<Secret[]>;
  }): Promise<Runner>;
}

export type WayOutcome =
  { ok: true; rows: Row[] } | { ok: false; reason: 'signed_out' | 'broken'; problem: string };

/**
 * One live browser. Every answer AND every error must have secrets hidden already.
 * Use `sealed` to do that in one place.
 */
export interface Runner {
  tabs(): Promise<TabInfo[]>;
  openTab(url?: string): Promise<TabInfo>;
  closeTab(tab: string): Promise<void>;
  go(tab: string, url: string): Promise<TabInfo>;
  observe(tab: string): Promise<Omit<Observation, 'cut'>>;
  act(tab: string, action: Action): Promise<TabInfo>;
  /** Must check the secret's allowed sites against the page AND the field's frame. */
  fill(tab: string, ref: string, secret: string): Promise<void>;
  /** Tries one way of a shortcut, without touching the agent's tabs. */
  tryWay(
    sheet: Sheet,
    shortcut: string,
    way: number,
    inputs: Record<string, string>,
  ): Promise<WayOutcome>;
  /** Saves everything and closes the browser. Safe to call twice. */
  close(): Promise<void>;
  /** Settles when the browser is gone, for any reason. */
  readonly gone: Promise<void>;
}

export interface SheetSource {
  /** Sheets for a host: its own first, then the shared one for the site. */
  find(host: string): Promise<{ own?: Sheet; shared?: Sheet }>;
}

/** One line in the log. Never holds typed text, page text or secrets. */
export interface TimelineEvent {
  at: string;
  tenant: string;
  agent: string;
  call: string;
  env?: string;
  target?: string;
  result: string;
  ms: number;
}

export interface Timeline {
  /** Must not throw: a full disk should not make a finished action look failed. */
  add(event: TimelineEvent): Promise<void>;
}
