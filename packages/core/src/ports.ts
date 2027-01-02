import type { PageKind, Reading, SiteMap, Step } from '@matcha/blanks';
import type { Asking, Picked, Sending, WaysFound } from '@matcha/manifest';
import type {
  Action,
  Box,
  EnvInfo,
  ForPage,
  FromPage,
  LogEvent,
  RequestInfo,
  Secret,
  SecretInfo,
  TabInfo,
  VaultHead,
  VaultItem,
} from '@matcha/protocol';
import type { Ruling } from './censor.ts';
import type { ToHide } from './hide.ts';
import type { Named, Use } from './names.ts';

export type { CodeSeed, Passkey, Secret } from '@matcha/protocol';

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
  /** Runs on the machine itself. Only its links let a person pick the first password. */
  is_local?: boolean | undefined;
  /** Which key it came with, so that whatever it starts can end with that key. Not the key itself. */
  key?: string | undefined;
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
  /** Thrown away when its browser closes. */
  temporary?: boolean | undefined;
  /** Only opens while its person has unlocked it, and may use their only-me secrets. */
  only_me?: boolean | undefined;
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

/** What an agent may know: everything but the values. */
export const secretInfo = ({ name, kind, sites, username, tags, ...held }: Secret): SecretInfo => ({
  name,
  kind,
  sites,
  ...(username !== undefined && { username }),
  has: [
    ...(held.value ? [kind === 'login' ? ('password' as const) : ('key' as const)] : []),
    ...(held.code ? ['code' as const] : []),
    ...(held.passkeys?.length ? ['passkey' as const] : []),
  ],
  ...(tags?.length && { tags }),
});

/** A secret in the vault, safe to show. */
export type Kept = SecretInfo & { environments: string[]; only_me: boolean };

/**
 * What can't be made again: passwords, code seeds, passkeys and API keys. Each one is kept once,
 * and lists the environments that may use it. So a new password is new everywhere, and an
 * environment can be thrown away without losing one.
 *
 * This is the side for agents. It never says what is in the only-me vault while that is locked.
 */
export interface Vault {
  /** All of them, safe to show, with who may use them. */
  list(tenant: string): Promise<Kept[]>;
  /**
   * Real values, for one environment. Never an only-me secret for an ordinary one, also not when
   * it lists that name: it may be left from an only-me environment that was thrown away.
   */
  granted(tenant: string, environment: Place): Promise<Secret[]>;
  /** Real values of all of them, and what they were before. Only to know what to hide. */
  everything(tenant: string): Promise<Secret[]>;
  /**
   * Keeps a secret, or adds to one: a passkey to a login that only had a password. What an only-me
   * environment makes is only-me too.
   * Throws NEEDS_PERSON when that would change something that is there.
   * Throws NOT_ALLOWED when the name belongs to a secret this environment can't use.
   */
  put(tenant: string, environment: Place, secret: Secret): Promise<void>;
  /**
   * Lets one more environment use a secret. Throws NOT_FOUND when there is no such secret. An
   * only-me secret is shared by its person, with `unlock`.
   */
  share(tenant: string, name: string, environment: string): Promise<void>;
  /** Puts a tag on some of those that `environment` may use, or takes it off. */
  tag(
    tenant: string,
    environment: Place,
    names: string[],
    tag: string,
    isOn: boolean,
  ): Promise<void>;
  /** For an environment that is thrown away. Its secrets stay. */
  leave(tenant: string, environment: string): Promise<void>;
  /** May agents use the only-me vault now? `none` when it is empty or not there yet. */
  onlyMe(tenant: string): Promise<'none' | 'locked' | 'open'>;
  lock(tenant: string): Promise<void>;
}

/** Where a secret is used. */
export type Place = Pick<Environment, 'id' | 'only_me'>;

/** How a person shows that a vault is theirs. */
export type Proof = { password: string } | { recovery: string };

/** The same vault for the person it belongs to: a password manager. Agents never get this. */
export interface VaultDesk {
  /** Did this person pick a password yet? */
  known(tenant: string): Promise<boolean>;
  /** Picks the first password, and gives back a recovery code to show once. Throws after that. */
  choose(tenant: string, password: string): Promise<{ recovery: string }>;
  /** Undefined when the proof is wrong. Agents don't notice: they need `unlock`. */
  open(tenant: string, proof: Proof): Promise<OpenDesk | undefined>;
  /** A new password. The recovery code stays the same. False when the proof is wrong. */
  setPassword(tenant: string, proof: Proof, password: string): Promise<boolean>;
  /**
   * For when someone else may have the old recovery code or password: new keys for everything, and
   * a new recovery code. Undefined when the password is wrong.
   */
  renew(tenant: string, password: string): Promise<{ recovery: string } | undefined>;
}

/** The vault in front of its person. Throws LOCKED after someone made new keys. */
export interface OpenDesk {
  items(): Promise<DeskItem[]>;
  /** With its values. One at a time, so that each look can be written in the log. */
  item(id: string): Promise<(VaultItem & { only_me: boolean }) | undefined>;
  /**
   * Like `Vault.put`, but a person may change what is there. For another site it starts over: an old
   * password never comes along to a place that it was not for.
   */
  put(environment: Place, secret: Secret): Promise<void>;
  /** Adds those without an id and changes the others, all or none of them. */
  save(drafts: ItemDraft[]): Promise<void>;
  remove(id: string): Promise<void>;
  /** Lets agents use the only-me vault, until `lock`. This environment may use exactly these. */
  unlock(environment: string, ids: string[]): Promise<void>;
}

export type DeskItem = Kept & { id: string };

/** What a person fills in. What they can't see, like passkeys, stays as it is. */
export interface ItemDraft
  extends Pick<Secret, 'name' | 'kind' | 'sites' | 'username' | 'value' | 'tags'> {
  id?: string | undefined;
  only_me: boolean;
  environments: string[];
  note?: string | undefined;
  /** Left out means no change. */
  code?: Secret['code'] | 'none';
}

/**
 * The database under a vault. It keeps closed boxes and can't open them, so it never has to be
 * trusted with a secret. See docs/11-vault-protocol.md.
 */
export interface VaultStore {
  /** The head, and the boxes written after revision `since`. Undefined when there is no such vault. */
  read(
    vault: string,
    since?: number,
  ): Promise<{ revision: number; head: VaultHead; boxes: Box[] } | undefined>;
  /**
   * Writes all of this or nothing, as revision `after + 1`. False when the vault is not at `after`
   * any more: someone else was first, so read again and redo it. A new vault is at 0 and needs a head.
   */
  write(
    vault: string,
    change: { after: number; head?: VaultHead; boxes?: Omit<Box, 'revision'>[] },
  ): Promise<boolean>;
  /** Everything about it, for good. */
  delete(vault: string): Promise<void>;
}

/**
 * Anyone, or anything, that can open a vault: a person, a recovery code on paper, this machine, a
 * key service in the cloud. A vault doesn't know the difference. It only knows they have a key.
 */
export interface KeyHolder {
  /** Which lock is theirs. */
  name: string;
  /** Their key for one vault. With the hint of their lock it is the same one as before, else new. */
  key(vault: string, hint?: string): Promise<{ key: Uint8Array; hint?: string }>;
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
    /** What may not show of some sites, fresh each time. `Censor` knows what to do with them. */
    manifests: () => Promise<Ruling[]>;
  }): Promise<Runner>;
  /**
   * Fills a new environment with the logins and site data of one that is running, or only
   * those of some sites. Cookies are as good as passwords, so they go straight from one to the
   * other and never through the gateway. Gives back what could not be copied.
   */
  copy(from: Runner, to: Environment, sites?: string[]): Promise<{ notices: string[] }>;
  /**
   * Stops this browser, and opens this tab in an ordinary window, with the same logins. It is for a
   * person, and MUST NOT be driven or looked at.
   * Leave out where there is no screen.
   */
  lend?(from: Runner, tab?: string): Promise<Lent>;
}

/**
 * A room for an automation to run in. Nobody has checked its code, and agents may start it without asking anyone. So
 * the room MUST have no way out but `ask`: no files, no internet, no other program, and none of the logins.
 */
export interface Room {
  /** The code without its types. They are only for whoever writes it. Code that is made to break this MUST NOT. */
  plain(code: string): Promise<string>;
  /** `code` is what `readAutomation` makes of it. What it asks is not what it should be, until someone has looked. */
  open(code: string, ask: (asked: unknown) => Promise<unknown>): Promise<OpenRoom>;
}

export interface OpenRoom {
  /** Runs it once, and never throws. More than one can run at the same time. The first one is number 0. */
  run(given: Record<string, string>): Promise<Ended>;
  /** Ends all that still runs in there, also what never would by itself. */
  close(): Promise<void>;
}

/** Something that the code wants from Matcha. */
export interface Asked {
  /** Which run it is for. */
  run: number;
  /** Which `on(…)` it is, and so which tab. */
  at: number;
  site: string;
  word: string;
  given: unknown[];
  /** Where in the code that stands. */
  line?: number | undefined;
}

export type Ended =
  /** What it gave back, and what it said on the way. */
  | { gave: unknown; said: string[] }
  | { problem: string; line?: number | undefined; said: string[] };

/** A window that a person has for themselves. */
export interface Lent {
  /** Settles when it is gone, and its logins are saved. */
  closed: Promise<void>;
  /** Safe to call when it is closed. */
  close(): Promise<void>;
}

/** Something that was hidden, and turned out to be only an id. */
export interface Unhidden {
  number: string;
  value: string;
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
  /** The part that changed, as it is now. New lines start with "+". */
  now: string[];
  hidden: string[];
  notices: string[];
  /** Nothing changed at all, also not how anything looks. */
  untouched?: boolean;
  /** Why the browser did not send a form: something in it is missing, or not right. */
  refused?: string | undefined;
  /** What was used, like: button "Buy". For the log. */
  what?: string | undefined;
}

/** How far signing in got. */
/** What a runner says when nothing came of a passkey. */
export const NO_PASSKEY = 'The page did not ask for a passkey.';

export interface SignedIn extends Look {
  signed_in: boolean;
  /** The site took it all, but its page doesn't show whether you are in. */
  unsure?: boolean | undefined;
  did: string[];
  problem?: string | undefined;
  next?: string | undefined;
}

/** What came of asking for files. */
export interface Downloaded {
  files: FromPage[];
  problems: { name: string; problem: string }[];
  /** What pressing did, when no file came of it. */
  look?: Change | undefined;
  notices: string[];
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

/** What a site's own data said. */
export interface DataAnswer extends Picked {
  url: string;
  status: number;
  /** All of the data, for a program that wants it like that. What is secret is hidden in there too. */
  whole?: unknown;
  /** What came in place of data: how it begins, or the title of a page. */
  instead?: string | undefined;
  /** When nothing was asked, or nothing of it is on a page: what is, in lines that say how to ask for it. */
  there?: string[] | undefined;
}

export interface WorkedOut extends WaysFound {
  url: string;
  notices: string[];
  /** Those that have all of the values, but can't be asked again without the page. */
  refused: { request: string; why: string }[];
  /** All that was sent by what someone did there, also what nobody can take over. */
  sent: string[];
  /** What someone saw, by its name, that the page does not say anywhere. */
  unsaid?: string[];
  /** For a request that was the form of its page: what was in there already, and went along just like that. */
  kept?: Record<string, Record<string, string>>;
  /** The same for what was set there and can be there a few times, like the boxes of one question. */
  lists?: Record<string, Record<string, string>>;
  /** And what code of its page has put in there, and nobody has set. It can be something else for another one. */
  filled?: Record<string, string[]>;
  /** For a request: what the page had in its fields before anyone did something there. */
  began?: Record<string, string[]>;
}

/** What came of something that was sent to a site. */
export interface SendAnswer extends DataAnswer {
  /** Why nobody can tell if it got there. Then it must not be sent again before someone has looked. */
  unsure?: string | undefined;
  /** The site's own words for what went wrong, although it answered. */
  refused?: string | undefined;
  /** A few words in place of data, like "OK". */
  says?: string | undefined;
  /** What it says about the thing that it made or changed. Only when no fields are asked. */
  made?: Record<string, string> | undefined;
  /** When it took something, and then led on to a page. */
  landed?: Landed | undefined;
  /** Nothing was sent, because the form of its page does not have what it should have. */
  isOther?: boolean | undefined;
  /** For a form that was filled in by hand: its page has now what was sent. So it was taken. */
  isTaken?: boolean | undefined;
  /** Nothing shows that, and nothing says no either. So whoever sent it goes on, and hears where it led. */
  leadsOn?: boolean | undefined;
  /** What the page that came says, and the one before did not. */
  remarks?: string[] | undefined;
  /** The form says now what was sent, but it did that before too. So that does not show anything. */
  isSame?: boolean | undefined;
  /** What was sent stands on the page that came. That can be good, or it says what was not taken. */
  isShown?: boolean | undefined;
  /** It asks for a password, and the page with the form did not. */
  asksPassword?: boolean | undefined;
}

/** For whoever sends many that are alike. */
export interface Judging {
  /** What the page that it leads to has to say. */
  words?: string[] | undefined;
  /** What is sent in there, as someone would read it on that page. */
  sent?: string[] | undefined;
  /** What has to be in the form of its page. If there is something else, nothing may be sent. */
  same?: Record<string, string> | undefined;
}

/** Most forms lead on to another page when they were taken. */
export interface Landed {
  url: string;
  /** The words that say that it worked are on that page. */
  isSeen: boolean;
  /**
   * All that was sent is on that page, like in a list of what is there. A site says "Saved" only once, on the next
   * page that anyone asks for. So when a few are sent at the same time, this is what shows that it worked.
   */
  isThere?: boolean | undefined;
  /**
   * It is the page with the form again. Is all that was sent in there now? Words on it are no proof, when a few
   * are sent at the same time: a site says "Saved" on the next page that anyone asks for.
   */
  isKept?: boolean | undefined;
  /** It led nowhere. This is what came back in place of data: the words in a piece for the page that has sent it. */
  words?: string[] | undefined;
}

/** A page to read blanks from. */
export interface Visit {
  address: string;
  /** What kind of page it is, or could be. Best first. */
  kinds: PageKind[];
  /** The other kinds on this site, for when the address leads to one of those. */
  others?: PageKind[];
  /** The blanks in its address. */
  values: Record<string, string>;
  names: string[];
  /** For lists: read on to the next pages, until there are this many. */
  limit?: number | undefined;
}

/** A page that was looked at without a tab. */
export interface Glance {
  url: string;
  title: string;
  status?: number | undefined;
  lines: string[];
}

export interface Found extends Reading {
  url: string;
  title?: string;
  status?: number | undefined;
  /** For lists: there may be more on pages after this one. */
  more: boolean;
  notices: string[];
  /** The site's own data, the page as it was sent, or the page as the browser draws it. */
  by: 'data' | 'finished' | 'page';
  /** Which of the kinds it was. The others come after them. */
  kind: number;
  /** It wants a login, and shows nothing else. */
  signed_out?: boolean;
}

/** A blank that was changed. */
export interface Moved {
  name: string;
  from: string;
  to: string;
}

export interface Taught {
  /** The kind of page this is, with what was learned. */
  kind: PageKind;
  /** The address it was known by before, if that changed. */
  old?: string | undefined;
  learned: string[];
  /** How many pages each one was shown on. */
  lessons: Record<string, number>;
  /** Not on the page. */
  absent: string[];
  /** Several things here are on, or off. */
  vague: string[];
  /** Lists, of which only one value was given. */
  few: string[];
  /** Choices, but another one is picked. */
  unpicked: string[];
  /** What the page says for each. Lists are left out. */
  values: Record<string, string>;
  /** What was changed in this tab before, and can be changed the same way from now on. */
  moves: Moved[];
}

export interface Watched {
  /** The kind of page this is, with how it was changed. */
  kind: PageKind;
  moves: Moved[];
  /** These changed too, but nobody could do that again from what was seen. */
  unclear: string[];
  /** These say `to` now, but a fresh page still says `from`. */
  unsaved: Moved[];
}

/**
 * Where something is that was asked for by name, and what kind of thing. Or why it is not found,
 * and if the page has been still for so long that it will not come any more.
 */
export type Target =
  | ({ ref: string; as?: string } & Held)
  /** `others` are sites with a page inside this one, that whoever has the tab can't see. */
  | (Exclude<Named, { ref: string }> & { isStill?: boolean; others?: string[] });
/** A `menu` is a button that opens a list. */
export type Kind = 'field' | 'list' | 'on' | 'off' | 'menu' | 'button';

/** What a thing is, and what is in it as far as that can be told without saying what someone typed. */
export interface Held {
  is: Kind;
  /** What is picked in a list. */
  picked?: string[];
  /** Nothing is filled in. */
  isEmpty?: boolean;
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
 * For whom a tab is, as long as a program has it. A page can go on to another site by itself, at any moment. So only
 * the browser can tell where it is when something is read or pressed there. It counts for the tabs that come out of
 * this one too.
 */
export interface Only {
  /** What is on any other site is not there for it, and can't be pressed. */
  sites: string[];
  /**
   * Also not when it is a page inside of a page, and then that one doesn't hear a press or a letter either. Otherwise
   * it is a part of the page around it.
   */
  isStrict?: boolean;
  /**
   * What someone wrote for that program: its code, and what it was given. Nobody hides from them what is in there.
   * What it puts together by itself can be a guess, and it can try them all.
   */
  wrote?: string;
  /** From then on it is a tab like all others. */
  isOver?: boolean;
}

/**
 * One live browser. Every answer AND every error must have secrets hidden already.
 * Use `sealed` to do that in one place. Only `picture` is raw, because only a person sees it.
 */
export interface Runner {
  tabs(): Promise<TabInfo[]>;
  open(url: string, only?: Only): Promise<Look>;
  /** Without an address: the same page again. Never when that would send a form twice. */
  go(tab: string, url?: string): Promise<Look>;
  back(tab: string): Promise<Look>;
  close(tab: string): Promise<void>;
  look(tab: string, only?: Only): Promise<Look>;
  /**
   * Waits for a text. With `givesUp` only as long as it can still come: `isStill` says that this is a new page,
   * that nothing moves there any more, and that it has no line open to its site.
   */
  wait(
    tab: string,
    text: string,
    ms: number,
    how?: { givesUp?: boolean },
  ): Promise<TabInfo & { found: boolean; isStill?: boolean }>;
  /** Waits for all that came of what was done with `quick`. */
  settle(tab: string): Promise<void>;
  /**
   * `passkey` names the login that answers if the page asks for one. Without it, a page that asks just
   * waits. `choose` picks from any list, also from one that the site made out of a button and a box.
   */
  act(
    tab: string,
    action: Action,
    more?: {
      passkey?: string | undefined;
      /** Does not wait for what comes of it, because the next step says what to wait for. */
      quick?: boolean;
      /** To do it once more does no harm. So it says `REF_STALE` as soon as the thing goes away. */
      again?: boolean;
      /** How long the choices in a list may take to show up. */
      ms?: number;
    },
  ): Promise<Change>;
  /** Looks at a page without opening a tab, and gives late words a moment to show up. */
  glance(url: string, words: string[]): Promise<Glance>;
  /** Finds something by its name, and waits this long for it to show up. */
  find(tab: string, name: string, use: Use, ms: number): Promise<Target>;
  /** Must check the secret's allowed sites against the page AND the field's frame. */
  fill(
    tab: string,
    ref: string,
    secret: string,
    more?: { user?: string | undefined; enter?: boolean; code?: boolean; quick?: boolean },
  ): Promise<Change>;
  /** Does all of `fill` and more, on as many pages as it takes. Same checks. */
  signIn(secret: string, tab?: string): Promise<SignedIn>;
  /**
   * What came of steps that were to sign in, in this tab. `from` is the page where they began, and
   * `isProven` means that they ended with something that only shows then.
   */
  signedIn(
    tab: string,
    secret: string,
    how: { from: string; isProven: boolean; did: string[] },
  ): Promise<SignedIn>;
  /**
   * Keeps a secret that a site showed. Only its length comes back. `ref` is the number of one that was
   * hidden, like h1, and that needs no tab. Or it is something on a page that holds just the secret.
   */
  save(
    tab: string | undefined,
    ref: string,
    as: {
      name: string;
      as: 'key' | 'password' | 'code';
      username?: string | undefined;
      tags?: string[] | undefined;
    },
  ): Promise<SecretInfo & { letters: number }>;
  /**
   * What was hidden only for looking random, by number. From then on it may show. Never one that is
   * sure to be a secret.
   */
  show(numbers: string[]): Promise<Unhidden[]>;
  /** Gives files to the field at a ref, or called this, or to what asks for one when pressed. */
  upload(tab: string, place: string, files: ForPage[]): Promise<Change>;
  /**
   * What pressing this gives, or what the tab has already. `from` can also be an address. Never more
   * bytes than `most`: the rest stays in the tab. Without `ms` it stops when the page is still.
   * `next` is the name of what is pressed after this. If that only shows up now, like in a list of
   * formats, this was a step on the way there: no file, and no problem either.
   */
  download(
    from: string,
    how: {
      ref?: string | undefined;
      next?: string | undefined;
      ms?: number | undefined;
      most: number;
    },
  ): Promise<Downloaded>;
  /**
   * What shows in a tab now, or this part of it, as a PNG in base64. "d2" is the second drawing there,
   * like a chart. Secrets MUST be covered in it, because nobody can do that afterwards. `hidden` says
   * which.
   */
  screenshot(
    tab: string,
    ref?: string,
  ): Promise<TabInfo & { picture: string; hidden: string[]; notices: string[] }>;
  /** Must check a secret's allowed sites against the address, and follow no one elsewhere. */
  request(wanted: WebRequest): Promise<WebAnswer>;
  /**
   * Asks a site for its data from inside the browser, as whoever is signed in there. Never goes along to
   * another site, and for a program to none that is not its own. Only the fields come back.
   */
  get(wanted: Omit<Asking, 'do'>, only?: Only): Promise<DataAnswer>;
  /**
   * Sends something to a site from inside the browser, as whoever is signed in there. MUST send it only
   * once, whatever happens, and never to another site, like `get`. It throws only when nothing was sent. In an
   * answer that is a page, `instead` is there.
   */
  send(wanted: Omit<Sending, 'do'>, how?: Judging, only?: Only): Promise<SendAnswer>;
  /** What websites keep in this environment. Never the values. */
  sites(): Promise<EnvInfo['sites']>;
  html(tab: string, ref: string): Promise<{ inside: string[]; html: string }>;
  /** With a text: also says in which answers it is, and where. */
  requests(tab: string, find?: string): Promise<RequestInfo[]>;
  /**
   * Works out the steps from these values to what a tab shows now, or to what was changed there. Nothing
   * of it was tried. With `seen` it looks for that, by the names that are given there. What is the same for
   * another one is mostly a menu, so that does not count, unless someone is sure of it.
   */
  workOut(
    tab: string,
    values: Record<string, string>,
    seen: Record<string, string>,
    isSure?: boolean,
  ): Promise<WorkedOut>;
  /** One of them, with what came back for it. */
  requestOf(tab: string, request: string): Promise<RequestInfo & { body: string }>;
  /** Where a tab went when it had sent this, as long as it is still there. Undefined when it stayed. */
  landed(tab: string, request: string, words: string[]): Promise<Landed | undefined>;
  /** Reads blanks the quickest way it knows, without touching the agent's tabs. */
  read(visit: Visit): Promise<Found>;
  /** Learns where these are on a tab. A value like "@e3" points at something. */
  teach(tab: string, map: SiteMap, told: Record<string, string[]>): Promise<Taught>;
  /** Looks up known answers, to find blanks again after a new design. Nothing when none moved. */
  findAgain(kind: PageKind, names: string[], origin: string): Promise<PageKind | undefined>;
  /** Did what the agent just did in this tab change a blank, for good? Then this is how. */
  watch(tab: string, map: SiteMap): Promise<Watched | undefined>;
  /** Does these steps, each one once. It stops at the first that does not work. */
  perform(tab: string, steps: Step[]): Promise<{ did: string[]; problem?: string }>;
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
  /** Started by the agent on this machine, and not by one with a key that can be taken back. */
  is_local?: boolean | undefined;
  key?: string | undefined;
}

/**
 * Carries what programs send, and puts keys in on the way to their own sites. The programs only
 * ever have `[secret: name]`.
 */
export interface Courier {
  /** The pass opens the door for this one program. The certificate is what it has to trust. */
  admit(program: Program): Promise<{ pass: string; certificate: string }>;
}

/** What is known about websites: one map for each host. */
export interface SiteMaps {
  find(tenant: string, host: string): Promise<SiteMap | undefined>;
  /** Changes what this tenant knows. One at a time, so nothing gets lost. */
  change(
    tenant: string,
    host: string,
    change: (map: SiteMap | undefined) => SiteMap | undefined,
  ): Promise<void>;
}

/** A manifest as it was written. */
export interface Written {
  site: string;
  code: string;
  /** Where a person can change it, like the way to a file. */
  place?: string;
}

/** What people want hidden on sites, as the code that says so. One for each site. */
export interface ManifestStore {
  /** Must throw when it can't tell. Otherwise everything would show. */
  all(tenant: string): Promise<Written[]>;
  /** In place of the one that was there. */
  write(tenant: string, site: string, code: string): Promise<void>;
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
