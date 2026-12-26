import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Control,
  kindAt,
  moveFrom,
  type PageKind,
  type Piece,
  readBlanks,
  type SiteMap,
  type Step,
  say,
  teachData,
  teachIn,
  valuesIn,
  withMove,
} from '@matcha/blanks';
import {
  BOT_CHECK,
  type Change,
  type CodeSeed,
  codeAt,
  compare,
  type Found,
  findNamed,
  type Glance,
  type Hand,
  hide,
  hideRandom,
  hideTokens,
  isBotCheck,
  type Kind,
  type Look,
  lineOf,
  type Moved,
  type Picture,
  pickFrom,
  type Runner,
  readSeed,
  type Secret,
  SHORTEST_SECRET,
  type SignedIn,
  secretInfo,
  type Target,
  type Taught,
  type ToHide,
  tidy,
  turnAt,
  type Use,
  type Visit,
  type WebAnswer,
  type WebRequest,
} from '@matcha/core';
import { askApi, checkAddress } from '@matcha/courier';
import {
  type Action,
  commandIn,
  type EnvInfo,
  finishAddress,
  MatchaError,
  type RequestInfo,
  type SecretInfo,
  sameSite,
  siteCovers,
  siteOf,
  type TabInfo,
} from '@matcha/protocol';
import type {
  BrowserContext,
  ElementHandle,
  Frame,
  JSHandle,
  Locator,
  Page,
  Request,
  Response,
} from 'playwright-core';
import { type Cover, coverOf, pressBeside } from './cover.ts';
import { type AskedField, findAsked } from './fields.ts';
import { ACT_MS, click, press, pressEnter } from './hands.ts';
import { framesOf, isPdf, Loading, outlineOf, PDF } from './loading.ts';
import { PasskeyDevice, type Touched } from './passkeys.ts';
import { plainAddress, Reader } from './reader.ts';
import {
  countState,
  isPartOf,
  newSession,
  openBlank,
  readSession,
  type Session,
  takeState,
  writeSession,
} from './session.ts';
import { type Progress, signIn } from './signing-in.ts';
import { Trail } from './trail.ts';

/** How long a page may take to show what it asked its site for. */
const LATE_MS = 2_500;
/** The same, when nothing changed at all. Most often nothing will. */
const LATE_SIGN_MS = 800;
/** Things. When more than this go away and nothing comes, the rest is still on its way. */
const MOST_GONE = 10;
const countOf = (lines: string[]) => lines.join(' | ').split(' | ').length;
/** Letters. More changes than this, at another address, is a new page. */
const MOST_CHANGED = 2_000;
/** A page where nothing moved for this long will not bring what is missing any more. */
const STILL_MS = 1_500;
/** Boxes take a moment to close. */
const CLOSING_MS = 400;
/** The options to name when the one that was asked for is not there. */
const MOST_NAMED = 8;
const LOAD_MS = 20_000;
/** The longest we watch a page after an action before saying what changed. */
const SETTLE_MS = 3_000;
const MOST_REQUESTS = 300;
/** Bigger answers are not what a page shows. */
const MOST_DATA = 3_000_000;
/** More things than this that say the same can't be told apart. */
const MOST_ALIKE = 40;
/** How long a page inside a page may take to answer. */
const FRAME_MS = 1_000;
/** How long a page may take to notice the mouse. */
const WIGGLE_MS = 500;
/** Sites need a moment between a click and asking for a passkey. */
const PASSKEY_MS = 8_000;
/** Codes stay hidden for a while after they were used. Later, the number means nothing. */
const CODE_HIDDEN_MS = 5 * 60_000;
/** A code this close to its end could be too late when it arrives. */
const CODE_LEFT_MS = 3_000;
/** How much of something that is in the way is enough to know it by. */
const LONGEST = 60;
/** How much of the words before something is enough to find it by. */
const BEFORE = 60;
/** An address that sounds like a place to sign in. */
const SIGN_IN_PAGE = /log.?in|sign.?in|auth|session|account/i;

interface Options {
  /** What the agent calls this environment. */
  name: string;
  context: BrowserContext;
  secrets: () => Promise<Secret[]>;
  toHide: () => Promise<ToHide[]>;
  keep: (secret: Secret) => Promise<void>;
  sessionFile: string;
  allowPrivate: boolean;
  saveEveryMs: number;
  /** Remember what is done here, to learn how to do it again. Off where it should leave no trace. */
  learns: boolean;
}

interface Tab {
  page: Page;
  /** The last one that it told us. */
  title: string;
  notices: string[];
  /** What the agent last saw, and which page that was. */
  seen?: { page: JSHandle; lines: string[]; at: string } | undefined;
  /** Hides random-looking text, because a new secret is on show. */
  private: boolean;
  status?: number | undefined;
  /** `from` is the page that made it. */
  requests: { id: string; from: string; request: Request; response?: Response }[];
  loading: Loading;
  trail: Trail;
  device: Promise<PasskeyDevice>;
  /** What it kept for itself when it was last saved. */
  storage?: Record<string, string> | undefined;
  /** A tab that this one opened, and that nobody looked at yet. */
  opened?: string | undefined;
  /** The address we already said "you have a login for this" about. */
  hinted?: string | undefined;
}

/** Drives one Chromium. Wrap it in `sealed` before giving it to anyone. */
export class ChromiumRunner implements Runner {
  readonly gone: Promise<void>;
  readonly #options: Options;
  readonly #context: BrowserContext;
  readonly #tabs = new Map<string, Tab>();
  readonly #typed = new Set<string>();
  /** One-time codes that were filled in, and when to stop hiding them. */
  readonly #codes = new Map<string, number>();
  /** The last turn each login used a code for. Sites take a code only once. */
  readonly #turns = new Map<string, number>();
  #session: Session = newSession();
  readonly #reader: Reader;
  readonly #timer: NodeJS.Timeout;
  #nextRequest = 1;
  #saving: Promise<void> = Promise.resolve();
  #stopping: Promise<void> | undefined;

  constructor(options: Options) {
    this.#options = options;
    this.#context = options.context;
    this.#reader = new Reader({
      context: options.context,
      hidePieces: (pieces, isPrivate) => this.#hidePieces(pieces, isPrivate),
      hideText: async (text) => hideTokens(hide(text, await this.toHide()).value),
      allowPrivate: options.allowPrivate,
    });
    this.#timer = setInterval(() => void this.#save().catch(() => {}), options.saveEveryMs);
    this.#timer.unref();
    this.gone = new Promise((resolve) => {
      this.#context.once('close', () => {
        clearInterval(this.#timer);
        resolve();
      });
    });
  }

  /**
   * The vault's secrets, and some it doesn't know: passwords someone typed, and login cookies.
   * HttpOnly is how a site says that not even its own pages may read a cookie.
   */
  async toHide(): Promise<ToHide[]> {
    const typed = [...this.#typed].map((value) => ({ name: 'typed password', value }));
    for (const [code, until] of this.#codes) if (until < Date.now()) this.#codes.delete(code);
    const codes = [...this.#codes.keys()].map((value) => ({ name: 'one-time code', value }));
    const cookies = (await this.#context.cookies().catch(() => []))
      .filter(({ httpOnly, value }) => httpOnly && value.length >= 16)
      .map(({ name, value }) => ({ name: `cookie ${name}`, value }));
    const secrets = await this.#options.toHide();
    return [...secrets, ...codes, ...cookies, ...typed];
  }

  async tabs(): Promise<TabInfo[]> {
    return Promise.all([...this.#tabs.keys()].map((id) => this.#info(id)));
  }

  async open(url: string): Promise<Look> {
    const address = checkAddress(finishAddress(url), this.#options.allowPrivate);
    const id = this.#adopt(await this.#context.newPage());
    try {
      await this.#visit(id, address);
    } catch (error) {
      // The agent never hears of this tab, so don't leave it behind.
      await this.#tabs.get(id)?.page.close();
      throw error;
    }
    return this.#arrived(id);
  }

  async go(id: string, url: string): Promise<Look> {
    const tab = this.#tab(id);
    const from = tab.page.url();
    const address = finishAddress(url, from);
    await this.#visit(id, checkAddress(address, this.#options.allowPrivate));
    const { host, pathname, search } = new URL(address);
    const isSameSite = host === URL.parse(from)?.host;
    if (isSameSite) tab.trail.add({ do: 'go', to: pathname + search });
    else tab.trail.end();
    return this.#arrived(id);
  }

  /** Answers first, and takes notes for later after that. Both keep the page busy. */
  async #arrived(id: string): Promise<Look> {
    const seen = await this.look(id);
    void this.#arrive(this.#tab(id));
    return seen;
  }

  async back(id: string): Promise<Look> {
    const tab = this.#tab(id);
    tab.trail.end();
    await tab.loading.leave();
    await tab.loading.watch();
    await tab.page.goBack({ waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    await settle(tab);
    return this.look(id);
  }

  async close(id: string): Promise<void> {
    await this.#tab(id).page.close();
  }

  async look(id: string): Promise<Look> {
    const tab = await this.#here(id);
    await tab.page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    let lines: string[];
    let info: TabInfo;
    let times = 0;
    do {
      if (tab.loading.movedOn) {
        await settle(tab);
        await tab.loading.arrive(0);
      }
      lines = await this.#remember(tab);
      info = await this.#info(id);
      // It can go on to another page meanwhile, and that one counts. Some never stop doing that.
    } while (tab.loading.movedOn && ++times < 3);
    await this.#hint(id);
    return {
      ...info,
      lines: lines.map(quietIn(tab)),
      hidden: [],
      notices: [
        ...(isBotCheck(await tab.page.title().catch(() => '')) ? [BOT_CHECK] : []),
        ...(lines.length === 0 && (await isPdf(tab.page)) ? [PDF] : []),
        ...newsOf(tab),
      ],
    };
  }

  async wait(id: string, text: string, ms: number): Promise<TabInfo & { found: boolean }> {
    const tab = this.#tab(id);
    const deadline = Date.now() + ms;
    const wanted = text.toLowerCase();
    for (;;) {
      await tab.loading.wake();
      const read = tab.loading.isAway ? [] : await this.#read(tab.page).catch(() => []);
      // Hide first. Otherwise "found" would let someone guess a secret letter by letter.
      const { value } = hide(read, await this.toHide());
      const lines = value.map(quietIn(tab));
      const found = lines.some((line) => line.toLowerCase().includes(wanted));
      if (found || Date.now() >= deadline) return { ...(await this.#info(id)), found };
      await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
    }
  }

  async act(
    id: string,
    wanted: Action,
    more: { private?: boolean; passkey?: string | undefined; quick?: boolean } = {},
  ): Promise<Change> {
    const tab = await this.#here(id);
    if (more.private) tab.private = true;
    return quietly(tab, () => this.#act(id, tab, wanted, more));
  }

  async #act(
    id: string,
    tab: Tab,
    wanted: Action,
    more: { passkey?: string | undefined; quick?: boolean },
  ): Promise<Change> {
    const action = wanted.do === 'choose' ? await this.#optionFor(tab, wanted) : wanted;
    const { passkey } = more;
    if (action.do !== 'scroll') {
      tab.trail.next();
      await this.#arrive(tab);
    }
    const isPrivate = passkey !== undefined || tab.private;
    const step = isPrivate ? undefined : await this.#stepFor(tab, action);
    const change = await this.#change(
      id,
      'ref' in action ? action.ref : undefined,
      () =>
        passkey
          ? this.#withPasskey(tab, passkey, () => this.#do(tab, action))
          : this.#do(tab, action),
      // Suggestions come a moment after the last letter.
      { isQuick: more.quick, isPatient: action.do === 'type' && !action.enter },
    );
    if (isPrivate || tab.private || tab.loading.isAway) tab.trail.end();
    else if (action.do !== 'scroll') {
      tab.trail.add((await this.#isClear(tab.page, step)) ? step : undefined);
    }
    if (tab.loading.isAway) return change;
    void this.#arrive(tab);
    if (action.do === 'click' && !change.lines) {
      const order = await this.#orderOf(tab, action.ref);
      if (order) change.notices.push(`This column is sorted now: ${order}.`);
    }
    const isSame = !change.lines && change.now.length + change.gone.length === 0;
    if (action.do === 'click' && isSame && !tab.page.isClosed() && !(await hears(tab.page))) {
      const again = commandIn(this.#options.name, `go ${id} ${quietAddress(tab, tab.page.url())}`);
      // Or it just went on to another page, and that is why it says nothing.
      if (tab.loading.movedOn) return this.#another(id, change);
      change.notices.push(
        `Clicks do not reach this page any more: Chromium has a box of its own open, like for paying. Open the page again: matcha ${again}`,
      );
    }
    return change;
  }

  async glance(url: string, words: string[]): Promise<Glance> {
    return this.#reader.glance(finishAddress(url), words);
  }

  async find(id: string, name: string, use: Use, ms: number): Promise<Target> {
    const tab = await this.#here(id);
    for (const end = Date.now() + ms; ; await sleep(100)) {
      // Hide first. Otherwise a name that is found would tell what a secret is.
      const outline = await outlineOf(tab.page).catch(() => '');
      const { value } = hide(outline, await this.toHide());
      const found = findNamed(quietIn(tab)(value), name, use);
      if ('ref' in found) {
        // It came after the last look, and only what was seen can be compared and learned.
        if (!tab.seen?.lines.some((line) => line.includes(`[${found.ref}]`))) {
          await this.#remember(tab);
        }
        const is = await (await this.#find(tab.page, found.ref)).evaluate(kindOfThing);
        return { ...found, is };
      }
      if ('many' in found) return found;
      const isStill = (await tab.loading.idleFor()) > STILL_MS;
      if (isStill || Date.now() >= end) return { ...found, ...(isStill && { isStill }) };
    }
  }

  /** Which way the column is sorted that this is the head of. Nothing else on a page shows it. */
  async #orderOf({ page }: Tab, ref: string): Promise<string | undefined> {
    if (page.isClosed()) return undefined;
    const thing = await this.#find(page, ref).catch(() => undefined);
    const said = await thing
      ?.evaluate((one) => one.closest('[aria-sort]')?.getAttribute('aria-sort'), undefined, {
        timeout: FRAME_MS,
      })
      .catch(() => undefined);
    if (said === 'ascending') return 'lowest or A first';
    return said === 'descending' ? 'highest or Z first' : undefined;
  }

  /** The device answers for one login only, and only while this one thing is done. */
  async #withPasskey(tab: Tab, name: string, work: () => Promise<void>): Promise<void> {
    const login = (await this.#options.secrets()).find((item) => item.name === name);
    const address = tab.page.url();
    if (login) checkUse(login, [address]);
    if (login && login.kind !== 'login') {
      throw new MatchaError('BAD_INPUT', `${name} is a key for an API. Pick another name.`);
    }
    const touched = await (await tab.device).touch(login?.passkeys ?? [], async (answered) => {
      await work();
      await answered(PASSKEY_MS);
    });
    if (touched) await this.#keepPasskey(name, login, touched);
    tab.notices.push(
      !touched
        ? 'The page did not ask for a passkey.'
        : touched.made
          ? `Made a passkey and saved it in ${name}.`
          : `Used the passkey of ${name}.`,
    );
  }

  async #keepPasskey(name: string, login: Secret | undefined, touched: Touched): Promise<void> {
    const { passkey, username } = touched;
    await this.#options.keep({
      name,
      kind: 'login',
      sites: login?.sites ?? [passkey.site],
      ...(!login?.username && username && { username }),
      passkeys: [passkey],
    });
  }

  /** Does something, and says what it changed. A whole new page is shown as it is. */
  async #change(
    id: string,
    ref: string | undefined,
    work: () => Promise<void>,
    {
      isQuick = false,
      isPatient = false,
    }: { isQuick?: boolean | undefined; isPatient?: boolean } = {},
  ): Promise<Change> {
    const tab = this.#tab(id);
    const { seen } = tab;
    const what = ref && seen && lineOf(seen.lines, ref);
    const done = {
      what: what ? what.split(' [')[0] : undefined,
      ...{ added: [], gone: [], now: [], hidden: [] },
    };
    tab.opened = undefined;
    await tab.loading.watch(await this.#frameOf(tab.page, ref));
    await work();
    await (isQuick ? tab.loading.wake() : settle(tab, isPatient));
    if (tab.page.isClosed()) {
      const notices = [...newsOf(tab), 'The page closed this tab.'];
      return { ...done, tab: id, url: '', title: '', notices };
    }
    const { loading } = tab;
    if (loading.isAway || !seen || !(await isStillOpen(tab.page, seen.page))) {
      return this.#another(id, done);
    }
    let { added, gone, now } = compare(seen.lines, await this.#remember(tab));
    // Nothing new here, but a new tab? Then that is where it goes on.
    if (tab.opened && now.length + gone.length === 0) {
      return { ...done, ...(await this.#follow(tab.opened, id)) };
    }
    // It asked the site for something, but shows nothing yet, or only took the old list away. Some
    // pages take their time for that, and an old list that is gone means that more is coming.
    const since = Date.now();
    const isHalf = () =>
      now.length === 0 &&
      (countOf(gone) > MOST_GONE
        ? Date.now() < since + LATE_MS
        : gone.length === 0 && Date.now() < since + LATE_SIGN_MS);
    while (!isQuick && loading.asked && isHalf() && !loading.movedOn && !tab.page.isClosed()) {
      await sleep(100);
      const last = tab.seen;
      if (!last || !(await isStillOpen(tab.page, last.page))) return this.#another(id, done);
      ({ added, gone, now } = compare(seen.lines, await this.#remember(tab)));
    }
    const info = await this.#info(id);
    if (!isQuick && loading.movedOn) return this.#another(id, done);
    // Some sites show another page without loading one. Then the page says it shorter.
    const letters = [...added, ...gone].join('\n').length;
    if (letters > MOST_CHANGED && placeOf(tab.page.url()) !== seen.at) {
      return { ...done, ...(await this.look(id)) };
    }
    return {
      ...done,
      ...info,
      added: added.map(quietIn(tab)),
      gone: gone.map(quietIn(tab)),
      now: now.map(quietIn(tab)),
      notices: newsOf(tab),
    };
  }

  /** What was done led to another page, so that is the answer. Or its site is slow. */
  async #another(id: string, done: Omit<Change, keyof TabInfo | 'notices'>): Promise<Change> {
    const tab = this.#tab(id);
    if (tab.loading.movedOn) await settle(tab);
    if (!tab.loading.isAway) return { ...done, ...(await this.look(id)) };
    const look = `matcha ${commandIn(this.#options.name, `look ${id}`)}`;
    const silent = `This was done, but the site has not answered yet. Do not do it twice. Look again in a moment: ${look}`;
    return { ...done, tab: id, url: '', title: '', notices: [...newsOf(tab), silent] };
  }

  /** The page in a tab that another one just opened. */
  async #follow(id: string, from: string): Promise<Look> {
    const tab = this.#tab(id);
    await tab.page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    await settle(tab);
    const seen = await this.#arrived(id);
    const said = newsOf(this.#tab(from)).filter((one) => one !== opens(id));
    return {
      ...seen,
      notices: [`It opened a new tab, ${id}. ${from} is still there.`, ...said, ...seen.notices],
    };
  }

  /** Lists say more than people do: "33.8 oz  $49.00 (553 left)". */
  async #optionFor(tab: Tab, action: Action & { do: 'choose' }): Promise<Action> {
    const list = await this.#find(tab.page, action.ref);
    const options = await list
      .evaluate(
        (element): string[] =>
          element instanceof HTMLSelectElement
            ? [...element.options].map((one) => one.label.trim())
            : [],
        undefined,
        { timeout: ACT_MS },
      )
      .catch((): string[] => []);
    if (options.length === 0) return action;
    // Hide first. Otherwise a wrong option would tell what is in the list.
    const { value } = hide(options, await this.toHide());
    const option = pickFrom(value, action.option);
    if (option !== undefined)
      return { ...action, option: options[value.indexOf(option)] ?? option };
    const close = value.filter((one) => one.toLowerCase().includes(action.option.toLowerCase()));
    const some = close.length > 0 ? close : value;
    const more = some.length > MOST_NAMED ? `, and ${some.length - MOST_NAMED} more` : '';
    const listed = some
      .slice(0, MOST_NAMED)
      .map((one) => JSON.stringify(one))
      .join(', ');
    const why = close.length > 1 ? 'could be more than one option' : 'is not in the list';
    throw new MatchaError(
      'BAD_INPUT',
      `${JSON.stringify(action.option)} ${why}. It has: ${listed}${more}.`,
    );
  }

  /**
   * Moves a cookie banner out of the way, the way that agrees to nothing. Everything else that
   * covers the thing is for the agent to decide about.
   */
  async #uncover(tab: Tab, thing: Locator, ref: string): Promise<void> {
    const cover = await coverOf(thing).catch(() => undefined);
    if (!cover) return;
    if (cover.no) {
      const name = await cover.no.innerText().catch(() => '');
      await click(cover.no);
      tab.notices.push(
        `A question about cookies was in the way, so Matcha pressed "${name.trim()}".`,
      );
      return;
    }
    // A calendar can still be open under the field before.
    if (cover.isSmall) await pressBeside(thing).catch(() => {});
    // A loading sign goes away by itself, and so does a box that is just closing.
    else if (cover.buttons.length === 0) return;
    if (!(await coverOf(thing).catch(() => undefined))) return;
    await sleep(CLOSING_MS);
    const still = await coverOf(thing).catch(() => undefined);
    if (still) throw await this.#coveredBy(tab, ref, still);
  }

  async #coveredBy(tab: Tab, ref: string, { says, buttons }: Cover): Promise<MatchaError> {
    // Cut only after hiding. Cutting first could leave half a secret that nothing matches.
    const { value } = hide(says, await this.toHide());
    const text = quietIn(tab)(value);
    const start = text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text;
    const listed = buttons.map((one) => JSON.stringify(one)).join(', ');
    const next = listed ? `Press one of these first: ${listed}.` : 'Try again in a moment.';
    return new MatchaError(
      'BAD_INPUT',
      `${ref} is covered by ${JSON.stringify(start || 'something without words')}. ${next}`,
    );
  }

  async #do(tab: Tab, action: Action): Promise<void> {
    const { page } = tab;
    switch (action.do) {
      case 'click':
        await use(action.ref, async () => {
          const thing = await this.#find(page, action.ref);
          await this.#uncover(tab, thing, action.ref);
          await click(thing).catch(async (error: unknown) => {
            const isCovered = /intercepts pointer events/.test(String(error));
            const cover = isCovered && (await coverOf(thing).catch(() => undefined));
            throw cover ? await this.#coveredBy(tab, action.ref, cover) : error;
          });
        });
        break;
      case 'type':
        await use(action.ref, async () => {
          const field = await this.#find(page, action.ref);
          await field.fill(action.text, { timeout: ACT_MS });
          if (action.enter) await pressEnter(page, field);
          else await hearKey(page);
        });
        break;
      case 'choose':
        await use(action.ref, async () =>
          (await this.#find(page, action.ref)).selectOption(
            { label: action.option },
            { timeout: ACT_MS },
          ),
        );
        break;
      case 'press':
        await press(page, action.key);
        break;
      case 'scroll':
        await press(page, action.to === 'down' ? 'PageDown' : 'PageUp');
        break;
    }
  }

  async fill(
    id: string,
    ref: string,
    name: string,
    more: { user?: string | undefined; enter?: boolean; code?: boolean } = {},
  ): Promise<Change> {
    const { page } = await this.#here(id);
    const secret = await this.#secret(name);
    const field = await (await this.#find(page, ref)).elementHandle({ timeout: ACT_MS });
    if (!field) throw stale(ref);
    const put = await this.#preparePut(field, secret, more.code ? 'code' : 'value');
    this.#tab(id).trail.end();
    const { user, enter } = more;
    const { username: text } = secret;
    if (user && !text) {
      throw new MatchaError('BAD_INPUT', `${name} has no user name saved. Type it yourself.`, {
        next: `type ${id} ${user} <user name>`,
      });
    }
    return this.#change(id, ref, async () => {
      if (user && text)
        await this.#do(this.#tab(id), { do: 'type', ref: user, text, enter: false });
      await put();
      if (enter) await pressEnter(page, field).catch(() => {});
      else await hearKey(page);
    });
  }

  async #secret(name: string): Promise<Secret> {
    const secret = (await this.#options.secrets()).find((item) => item.name === name);
    if (secret) return secret;
    throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
      next: 'secrets',
    });
  }

  /**
   * Every value a page gets goes through here. Checks first, against the exact element that is
   * then filled. If the page changes in between, filling fails instead of landing somewhere
   * we did not check.
   */
  async #preparePut(
    field: ElementHandle,
    secret: Secret,
    what: 'value' | 'code',
  ): Promise<() => Promise<void>> {
    const { name, kind, value, code } = secret;
    checkUse(secret, await addressesOf(field));
    const type = (await field.getAttribute('type'))?.toLowerCase();
    if (what === 'code') {
      if (!code) {
        throw new MatchaError(
          'BAD_INPUT',
          `${name} has no one-time codes. A person may have them.`,
          {
            next: `ask secret "The setup key for the codes of ${name}" --name ${name} --site ${secret.sites[0]}`,
          },
        );
      }
      return async () => putCode(field, await this.#freshCode(name, code));
    }
    if (!value) {
      const { has } = secretInfo(secret);
      const other = has.includes('passkey') ? '--passkey' : '--code';
      throw new MatchaError('BAD_INPUT', `${name} has no password, only a ${has}. See ${other}.`);
    }
    // Otherwise a page could talk the agent into posting it as a comment.
    if (type !== 'password') {
      throw new MatchaError(
        'NOT_ALLOWED',
        kind === 'login'
          ? `${name} is a login. It only goes in password fields.`
          : `${name} is a key. On a page it only goes in password fields. For an API, use "request" or "exec".`,
      );
    }
    return async () => {
      try {
        await field.fill(value, { timeout: ACT_MS });
      } catch {
        throw new MatchaError('BAD_INPUT', 'That is not a field that can be filled.');
      }
      if ((await field.inputValue()) !== value) {
        throw new MatchaError('SITE_CHANGED', 'The field did not keep the full value.');
      }
    };
  }

  /** A code that was not used yet and will not run out on the way. May wait for the next one. */
  async #freshCode(name: string, seed: CodeSeed): Promise<string> {
    const now = Date.now();
    const next = (turnAt(seed, now) + 1) * seed.period * 1000;
    const isUsed = this.#turns.get(name) === turnAt(seed, now);
    if (isUsed || next - now < CODE_LEFT_MS) await sleep(next - now + 100);
    const at = Date.now();
    this.#turns.set(name, turnAt(seed, at));
    const code = await codeAt(seed, at);
    this.#codes.set(code, at + CODE_HIDDEN_MS);
    return code;
  }

  async signIn(name: string, given?: string): Promise<SignedIn> {
    const login = await this.#secret(name);
    if (login.kind !== 'login') {
      throw new MatchaError('BAD_INPUT', `${name} is a key for an API, not a login.`, {
        next: 'help request',
      });
    }
    if (!given && !login.page) {
      throw new MatchaError(
        'NOT_FOUND',
        `Nobody has signed in with ${name} yet, so its sign-in page is not known. Open that page, then: matcha ${commandIn(this.#options.name, `sign-in ${name} <tab>`)}`,
        { next: `open ${login.sites[0]}` },
      );
    }
    const id = given ?? (await this.open(login.page ?? '')).tab;
    const tab = this.#tab(id);
    const { page, loading } = tab;
    const start = page.url();
    checkUse(login, [start]);
    tab.trail.end();

    const put = async (field: AskedField['field'], what: 'password' | 'code') =>
      (await this.#preparePut(field, login, what === 'code' ? 'code' : 'value'))();
    const requests = () => tab.requests.at(-1)?.id;
    const parts = { page, loading, login, put, requests };
    let progress: Progress | undefined;
    if (login.passkeys?.length) {
      const touched = await (await tab.device).touch(login.passkeys, async (answered) => {
        // Making a passkey is not signing in.
        const used = async (ms: number) => (await answered(ms)) === 'used';
        progress = await signIn({ ...parts, answered: used });
      });
      if (touched) await this.#keepPasskey(name, login, touched);
    } else {
      progress = await signIn(parts);
    }
    const { signed_in = false, did = [], stopped } = progress ?? {};
    if (signed_in) {
      const { origin, pathname } = new URL(start);
      this.#session.logins[siteOf(new URL(start).host)] = {
        secret: name,
        at: new Date().toISOString(),
      };
      await this.#options.keep({
        ...{ name, kind: 'login', sites: login.sites },
        page: origin + pathname,
      });
    }
    // The hint would only repeat what was just done.
    tab.hinted = page.url();
    return { ...(await this.look(id)), signed_in, did, ...explain(login, id, did, stopped) };
  }

  async save(
    id: string,
    ref: string,
    { name, as, username }: { name: string; as: 'key' | 'password' | 'code'; username?: string },
  ): Promise<SecretInfo & { letters: number }> {
    const tab = await this.#here(id);
    const field = await (await this.#find(tab.page, ref)).elementHandle({ timeout: ACT_MS });
    if (!field) throw stale(ref);
    const addresses = await addressesOf(field);
    const { host } = new URL(addresses[0] ?? '');
    if (!addresses.every((address) => siteCovers(host, address))) {
      throw new MatchaError('NOT_ALLOWED', 'A secret can only be saved from a secure page.');
    }
    const link = await field.getAttribute('href');
    const shown = await field.inputValue().catch(() => field.textContent());
    const value = (link?.startsWith('otpauth:') ? link : shown)?.trim() ?? '';
    if (as !== 'code' && (value.length < SHORTEST_SECRET || /\s/.test(value))) {
      throw new MatchaError(
        'BAD_INPUT',
        `${ref} does not hold just a secret: ${value.length} letters${/\s/.test(value) ? ', with spaces' : ''}. Pick the ref of the value itself.`,
      );
    }
    const secret: Secret = {
      name,
      kind: as === 'key' ? 'api_key' : 'login',
      // Keys are shown on one part of a site and used on another, like api.example.com.
      sites: [as === 'key' ? siteOf(host) : host],
      ...(username && { username }),
      ...(as === 'code' ? { code: readSeed(value) } : { value }),
    };
    await this.#options.keep(secret);
    // From now on the vault knows it, so it is hidden by name.
    tab.private = false;
    const saved = await this.#secret(name);
    return { ...secretInfo(saved), letters: value.length };
  }

  async request(wanted: WebRequest): Promise<WebAnswer> {
    const url = finishAddress(wanted.url);
    const secrets = await this.#options.secrets();
    return askApi({ ...wanted, url }, secrets, this.#options.allowPrivate);
  }

  async sites(): Promise<EnvInfo['sites']> {
    return countState(this.#context, this.#session);
  }

  /** Writes what another environment needs to start with the same logins. */
  async copyTo(sessionFile: string, sites?: string[]): Promise<{ notices: string[] }> {
    const { origins, logins } = this.#session;
    const { state, notices } = await takeState(this.#context, origins, sites);
    await writeSession(sessionFile, {
      ...newSession(),
      origins: origins.filter((origin) => isPartOf(new URL(origin).host, sites)),
      logins: Object.fromEntries(Object.entries(logins).filter(([site]) => isPartOf(site, sites))),
      arrived: state,
    });
    return { notices };
  }

  async html(id: string, ref: string): Promise<{ inside: string[]; html: string }> {
    const tab = await this.#here(id);
    await this.#rememberPasswords(tab.page);
    const found = await (await this.#find(tab.page, ref)).evaluate((element) => {
      const inside: string[] = [];
      for (let at = element.parentElement; at; at = at.parentElement) {
        const names = [at.id && `#${at.id}`, ...[...at.classList].map((name) => `.${name}`)];
        inside.unshift(at.localName + names.join(''));
      }
      return { inside, html: element.outerHTML };
    });
    return { ...found, html: quietIn(tab)(found.html) };
  }

  async requests(id: string): Promise<RequestInfo[]> {
    return this.#tab(id).requests.map(({ id: request, request: made, response }) => ({
      request,
      method: made.method(),
      url: quietAddress(this.#tab(id), made.url()),
      type: made.resourceType(),
      status: response?.status() ?? 0,
    }));
  }

  async body(id: string, request: string): Promise<string> {
    const tab = this.#tab(id);
    const found = tab.requests.find((item) => item.id === request);
    if (!found) {
      throw new MatchaError('NOT_FOUND', `There is no request ${request}.`, {
        next: `network ${id}`,
      });
    }
    const type = found.response?.headers()['content-type'] ?? '';
    if (found.response && !/json|text|javascript|xml/.test(type)) {
      throw new MatchaError('NOT_SUPPORTED', `${request} is not text. It is ${type || 'unnamed'}.`);
    }
    const body = await found.response?.text().catch(() => undefined);
    if (body === undefined) {
      throw new MatchaError(
        'NOT_FOUND',
        `The answer to ${request} is gone, because its page is closed. Go there again, then use the newest request.`,
        { next: `go ${id} ${quietAddress(tab, found.from)}` },
      );
    }
    await this.#rememberPasswords(tab.page);
    return quietIn(tab)(hideTokens(body));
  }

  async picture(id: string): Promise<Picture> {
    const { page } = await this.#here(id);
    const image = await page.screenshot({
      type: 'jpeg',
      quality: 65,
      scale: 'css',
      caret: 'initial',
      timeout: ACT_MS,
    });
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    return { data: image.toString('base64'), width, height };
  }

  async hand(id: string, input: Hand): Promise<void> {
    const { page, trail } = this.#tab(id);
    trail.end();
    await page.bringToFront().catch(() => {});
    switch (input.do) {
      case 'click':
        await page.mouse.click(input.x, input.y);
        break;
      case 'scroll':
        await page.mouse.move(input.x, input.y);
        await page.mouse.wheel(0, input.by);
        break;
      case 'text':
        await page.keyboard.type(input.text);
        break;
      case 'key':
        await page.keyboard.press(input.key);
        break;
    }
    await this.#rememberPasswords(page);
  }

  async read(visit: Visit): Promise<Found> {
    return this.#reader.read(visit);
  }

  async findAgain(kind: PageKind, names: string[], origin: string) {
    return this.#reader.findAgain(kind, names, origin);
  }

  async teach(id: string, map: SiteMap, given: Record<string, string[]>): Promise<Taught> {
    const tab = await this.#here(id);
    const { page } = tab;
    const refs = Object.values(given).flatMap((values) =>
      values.flatMap((value) => /^@((?:f\d+)?e\d+)$/.exec(value)?.[1] ?? []),
    );
    const handles = await Promise.all(
      refs.map(async (ref) => {
        const handle = await (await this.#find(page, ref)).elementHandle({ timeout: ACT_MS });
        if ((await handle?.ownerFrame()) === page.mainFrame()) return handle;
        throw new MatchaError(
          'NOT_SUPPORTED',
          `${ref} is on a page inside this page. Open that one by itself, and teach it there.`,
          { next: `html ${id} ${ref}` },
        );
      }),
    );
    const marks = handles.filter((handle) => handle !== null);
    const { page: now, marked } = await this.#reader.take(page, marks, tab.private);
    const pointed = new Map(refs.map((ref, index) => [`@${ref}`, marked[index] ?? -1]));
    const told = Object.fromEntries(
      Object.entries(given).map(([name, values]) => {
        const at = pointed.get(values[0] ?? '');
        return [name, at === undefined ? values : [{ piece: at }]];
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    const lesson = teachIn(map, now, told, today);
    const { learned, absent, vague, few, unpicked } = lesson;
    const names = learned.filter((name) => Object.hasOwn(lesson.kind.blanks, name));
    const said = readBlanks(now, lesson.kind.blanks, names);
    const isSaid = (other: typeof now, blanks = lesson.kind.blanks) =>
      JSON.stringify(readBlanks(other, blanks, names)) === JSON.stringify(said);

    let { kind } = lesson;
    if (names.length > 0) {
      const isFirst = Object.keys(kind.blanks).length === names.length;
      const finished =
        (isFirst || kind.finished) && (await this.#reader.sent(page.url(), (sent) => isSaid(sent)));
      const values = kind.examples[0]?.values ?? {};
      const data = finished ? undefined : await this.#dataFor(tab, kind, now, values, today);
      const { data: _, ...rest } = kind;
      kind = { ...rest, finished, ...(data && { data }) };
    }
    const moves: Moved[] = [];
    const past = await tab.trail.since(now.address);
    if (past) {
      for (const name of names) {
        const moved = this.#moveOf(kind, name, past, said.values);
        if (moved?.move && isEqual(moved.to, await this.#again(kind, now.address, name))) {
          kind = withMove(kind, name, moved.move) ?? kind;
          moves.push({ name, from: moved.from, to: moved.to });
        }
      }
      if (moves.length > 0) tab.trail.restart(now.address, now);
    }
    const lessons = Object.fromEntries(
      names.map((name) => [name, kind.blanks[name]?.lessons ?? 1]),
    );
    return {
      kind,
      old: lesson.old,
      learned,
      lessons,
      absent,
      vague,
      few,
      unpicked,
      moves,
      values: said.values,
    };
  }

  /** Which of the page's own requests said the same? Asked again, it has to say it again. */
  async #dataFor(
    tab: Tab,
    kind: PageKind,
    page: Parameters<typeof teachData>[1],
    values: Record<string, string[]>,
    today: string,
  ) {
    const { host } = new URL(page.address);
    const replies = tab.requests.filter(
      ({ from, request, response }) =>
        from === tab.page.url() &&
        request.method() === 'GET' &&
        ['xhr', 'fetch'].includes(request.resourceType()) &&
        response?.status() === 200 &&
        /json/.test(response.headers()['content-type'] ?? '') &&
        sameSite(new URL(request.url()).host, host),
    );
    const found = await Promise.all(
      replies.map(async ({ request, response }) => {
        const body = await response?.text().catch(() => undefined);
        if (!body || body.length > MOST_DATA) return undefined;
        const reply = await this.#reader.readData(request.url(), body);
        const data = reply && teachData(kind, page, values, today, reply);
        return data && { data, address: request.url() };
      }),
    );
    const all = found.filter((one) => one !== undefined);
    const size = ({ data }: (typeof all)[number]) => Object.keys(data.blanks).length;
    const [best] = all.toSorted((a, b) => size(b) - size(a));
    if (!best) return undefined;
    const again = await this.#reader.data(page.address, best.address);
    const names = Object.keys(best.data.blanks);
    const reading = again && readBlanks(again, best.data.blanks, names);
    const isSame =
      reading &&
      names.every((name) =>
        (values[name] ?? []).every((value) =>
          [reading.values[name], ...reading.rows.map((row) => row[name])].some(
            (one) => typeof one === 'string' && isEqual(one, value),
          ),
        ),
      );
    return isSame ? best.data : undefined;
  }

  async watch(id: string, map: SiteMap) {
    const tab = await this.#here(id);
    const address = tab.page.url();
    const past = await tab.trail.since(plainAddress(address));
    const kind = kindAt(map, address);
    const names = Object.entries(kind?.blanks ?? {}).flatMap(([name, { rows }]) =>
      rows ? [] : [name],
    );
    if (!past || !kind || names.length === 0) return undefined;
    const { page: now } = await this.#reader.take(tab.page);
    const { values } = readBlanks(now, kind.blanks, names);
    let next = kind;
    const moves: Moved[] = [];
    const unclear: string[] = [];
    const unsaved: Moved[] = [];
    for (const name of names) {
      const moved = this.#moveOf(kind, name, past, values);
      if (!moved) continue;
      const again = await this.#again(kind, address, name);
      if (!isEqual(moved.to, again)) {
        if (again) unsaved.push({ name, from: again, to: moved.to });
        continue;
      }
      if (!moved.move) unclear.push(name);
      const taught = moved.move && withMove(next, name, moved.move);
      if (taught) moves.push({ name, from: moved.from, to: moved.to });
      next = taught ?? next;
      tab.trail.restart(plainAddress(address), now);
    }
    const isNews = moves.length + unclear.length + unsaved.length > 0;
    return isNews ? { kind: next, moves, unclear, unsaved } : undefined;
  }

  /** What was done, when it gave a blank another value. */
  #moveOf(
    kind: PageKind,
    name: string,
    past: NonNullable<Awaited<ReturnType<Trail['since']>>>,
    now: Record<string, string>,
  ) {
    const names = Object.keys(kind.blanks).filter((one) => !kind.blanks[one]?.rows);
    const before = readBlanks(past.page, kind.blanks, names).values;
    const [from, to] = [before[name], now[name]];
    if (from === undefined || to === undefined || isEqual(from, to)) return undefined;
    const known = { ...valuesIn(kind.address, past.page.address), ...before };
    return { name, from, to, move: past.steps && moveFrom(past.steps, { from, to, known }) };
  }

  /** A field that was only filled in shows its new value too. So look again, the way anyone would. */
  async #again(kind: PageKind, address: string, name: string): Promise<string> {
    const visit = { address, kinds: [{ ...kind, data: undefined }], values: {}, names: [name] };
    const found = await this.#reader.read(visit).catch(() => undefined);
    return found?.values[name] ?? '';
  }

  async perform(id: string, steps: Step[]): Promise<{ did: string[]; problem?: string }> {
    const tab = await this.#here(id);
    const { page } = tab;
    const { host } = new URL(page.url());
    tab.trail.end();
    const did: string[] = [];
    for (const step of steps) {
      try {
        await tab.loading.watch();
        await this.#take(page, step, host);
      } catch (error) {
        return { did, problem: `Could not ${say(step)}. ${firstLine(error)}` };
      }
      did.push(say(step));
      await settle(tab);
      if (tab.loading.isAway) return { did, problem: 'The site has not answered yet.' };
    }
    return { did };
  }

  async #take(page: Page, step: Step, host: string): Promise<void> {
    if (step.do === 'press') return press(page, step.key);
    if (step.do === 'go') {
      const url = new URL(step.to, page.url());
      if (url.host !== host) throw new Error('That is another site.');
      const address = checkAddress(url.href, this.#options.allowPrivate);
      await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
      return;
    }
    let found = await this.#findControl(page, step.on);
    for (const end = Date.now() + ACT_MS; !found && Date.now() < end; ) {
      await sleep(200);
      found = await this.#findControl(page, step.on);
    }
    if (!found) throw new Error('It is not on the page.');
    if (step.do === 'click') await click(found);
    else if (step.do === 'choose') {
      await found.selectOption({ label: step.option }, { timeout: ACT_MS });
    } else {
      await found.fill(step.text, { timeout: ACT_MS });
      if (step.enter) await pressEnter(page, found);
      else await hearKey(page);
    }
  }

  /** Something that can be used again on the next page: the only one that says this. */
  async #findControl(
    page: Page,
    { role, name, at, copies }: Control,
  ): Promise<Locator | undefined> {
    const by = (text: string | RegExp) =>
      page
        .getByRole(
          role as Parameters<Page['getByRole']>[0],
          name ? { name: text, exact: true } : {},
        )
        .filter({ visible: true });
    let all = by(name);
    if (copies) return (await all.count()) > 0 ? all.first() : undefined;
    if (name && (await all.count()) === 0)
      all = by(new RegExp(`^\\s*${literally(name)}\\s*$`, 'i'));
    const count = await all.count();
    if (count < 2 || !at || count > MOST_ALIKE) return count === 1 ? all : undefined;
    const handles = await all.elementHandles();
    const { page: now, marked } = await this.#reader.take(page, handles);
    const places = marked.map((piece) => now.place('near', piece));
    const index = places.indexOf(at);
    return index >= 0 && places.lastIndexOf(at) === index ? all.nth(index) : undefined;
  }

  /** The same action, said in a way that works on another page too. Undefined when there is none. */
  async #stepFor(tab: Tab, action: Action): Promise<Step | undefined> {
    if (!this.#options.learns) return undefined;
    if (action.do === 'press') return action.key.length > 1 ? action : undefined;
    if (action.do === 'scroll') return undefined;
    const line = lineOf(tab.seen?.lines ?? [], action.ref) ?? '';
    const [, role, quoted] = /^\s*([\w-]+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line) ?? [];
    if (!role) return undefined;
    try {
      const name = quoted ? (JSON.parse(quoted) as string) : '';
      const target = await (await this.#find(tab.page, action.ref)).elementHandle({ timeout: 500 });
      if (!target || (await target.ownerFrame()) !== tab.page.mainFrame()) return undefined;
      const isIt = async (on: Control) => {
        const found = await this.#findControl(tab.page, on);
        return found?.evaluate((element, other) => element === other, target, { timeout: 500 });
      };
      let on: Control = { role, name };
      if (!(await isIt(on))) {
        const { page, marked } = await this.#reader.take(tab.page, [target]);
        const at = page.place('near', marked[0] ?? -1);
        const exact = { ...on, ...(at && { at }) };
        if (await isIt(exact)) on = exact;
        else if (action.do === 'choose') on = { ...on, copies: true };
        else return undefined;
      }
      if (action.do === 'click') return { do: 'click', on };
      if (action.do === 'choose') return { do: 'choose', on, option: action.option };
      return { do: 'type', on, text: action.text, enter: action.enter };
    } catch {
      return undefined;
    }
  }

  /** Several lists called "Theme" are copies of one when they all show what was picked in one. */
  async #isClear(page: Page, step: Step | undefined): Promise<boolean> {
    if (step?.do !== 'choose' || !step.on.copies) return true;
    const { role, name } = step.on;
    const all = page.getByRole(role as Parameters<Page['getByRole']>[0], { name, exact: true });
    const picked = await all
      .evaluateAll((lists) =>
        lists.map((one) => (one as HTMLSelectElement).selectedOptions?.[0]?.text ?? ''),
      )
      .catch(() => []);
    return picked.length > 1 && picked.every((one) => isEqual(one, step.option));
  }

  /** Remembers what a page says before anything is done there, to see later what changed. */
  async #arrive(tab: Tab): Promise<void> {
    const { page } = tab;
    if (!this.#options.learns || page.isClosed() || !/^https?:/.test(page.url())) return;
    const isPrivate = tab.private;
    await tab.trail.arrive(plainAddress(page.url()), async () => {
      return (await this.#reader.take(page, [], isPrivate)).page;
    });
  }

  /** All the words of a page at once: hiding them one by one takes far longer. */
  async #hidePieces(pieces: Piece[], isPrivate = false): Promise<Piece[]> {
    const list = await this.toHide();
    const safe = (text: string) => {
      const plain = hideTokens(hide(text, list).value);
      return isPrivate ? hideRandom(plain) : plain;
    };
    const texts = pieces.flatMap(({ name, text = '', before = '', link = '', filled = '' }) => [
      ...[name, text, before, link, filled],
    ]);
    const joined = safe(texts.join('\n')).split('\n');
    const all = joined.length === texts.length ? joined : texts.map(safe);
    return pieces.map((piece, index) => {
      const [name = '', text, before, link, filled] = all.slice(index * 5, index * 5 + 5);
      // Only now, because half a secret is not recognised.
      const justBefore = before?.slice(-BEFORE);
      const { in: around, nth, state, choice } = piece;
      return {
        ...{ name, in: around, nth },
        ...(state && { state }),
        ...(choice && { choice }),
        ...(filled && { filled }),
        ...(text && { text }),
        ...(justBefore && { before: justBefore }),
        ...(link && { link }),
      };
    });
  }

  /** Brings back what Chromium forgets: cookies without an end date, and open tabs. */
  async restore(): Promise<void> {
    const { arrived, ...session } = await readSession(this.#options.sessionFile);
    this.#session = session;
    if (arrived) {
      await this.#context.setStorageState(arrived);
      await this.#save();
    }
    await this.#context.addCookies(session.cookies);
    // Tabs keep their names, or an agent could come back and act on the wrong one.
    await Promise.all(
      session.tabs.map(async ({ id, url, storage }) => {
        const page = await this.#context.newPage();
        if (storage) await putStorage(page, url, storage).catch(() => {});
        this.#adopt(page, id);
        await this.#visit(id, url).catch(() => {
          this.#tabs.get(id)?.notices.push(`Could not reopen ${hideTokens(url)}`);
        });
      }),
    );
  }

  stop(): Promise<void> {
    this.#stopping ??= (async () => {
      try {
        await this.#save();
      } finally {
        await this.#context.close();
      }
    })();
    return this.#stopping;
  }

  /** One save at a time. */
  #save(): Promise<void> {
    const save = async () => {
      const all = (await this.#context.cookies()) as Session['cookies'];
      const cookies = all.filter((cookie) => cookie.expires === -1);
      const open = [...this.#tabs].filter(([, { page }]) => /^https?:/.test(page.url()));
      const tabs = await Promise.all(
        open.map(async ([id, tab]) => {
          const { page } = tab;
          tab.storage = await soon(readStorage(page), FRAME_MS, tab.storage);
          return { id, url: page.url(), ...(tab.storage && { storage: tab.storage }) };
        }),
      );
      await writeSession(this.#options.sessionFile, { ...this.#session, cookies, tabs });
    };
    this.#saving = this.#saving.catch(() => {}).then(save);
    return this.#saving;
  }

  #adopt(page: Page, id = `t${this.#session.nextTab++}`): string {
    const notices: string[] = [];
    const loading = new Loading(page, (news) => notices.push(news));
    const device = PasskeyDevice.plugIn(this.#context, page);
    // It is only missed when a passkey is needed, and then the error comes up again.
    device.catch(() => {});
    const trail = new Trail();
    const tab: Tab = {
      page,
      title: '',
      notices,
      private: false,
      requests: [],
      loading,
      trail,
      device,
    };
    this.#tabs.set(id, tab);
    page.on('close', () => this.#tabs.delete(id));
    page.on('framenavigated', (frame) => {
      const { origin } = new URL(frame.url());
      if (frame !== page.mainFrame() || !origin.startsWith('http')) return;
      if (!this.#session.origins.includes(origin)) this.#session.origins.push(origin);
    });
    page.on('crash', () => notices.push('The page crashed. Go to an address to start again.'));
    page.on('popup', (popup) => {
      tab.opened = this.#adopt(popup);
      this.#tab(tab.opened).private = tab.private;
      notices.push(opens(tab.opened));
    });
    page.on('download', () => notices.push('The page offered a download. Downloads are off.'));
    page.on('dialog', async (dialog) => {
      const kind = dialog.type();
      const box = kind === 'alert' ? 'an alert' : `a ${kind}`;
      notices.push(`The page showed ${box} and it was dismissed: ${dialog.message()}`);
      await dialog.dismiss().catch(() => {});
    });

    page.on('request', (request) => {
      const from = request.isNavigationRequest() ? request.url() : page.url();
      tab.requests.push({ id: `r${this.#nextRequest++}`, from, request });
      if (tab.requests.length > MOST_REQUESTS) tab.requests.shift();
    });
    page.on('response', (response) => {
      const request = response.request();
      const made = tab.requests.find((item) => item.request === request);
      if (made) made.response = response;
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        tab.status = response.status();
      }
    });
    return id;
  }

  /** The tab, once its page can be asked something. */
  async #here(id: string): Promise<Tab> {
    const tab = this.#tab(id);
    await tab.loading.arrive();
    await tab.loading.wake();
    return tab;
  }

  #tab(id: string): Tab {
    const tab = this.#tabs.get(id);
    if (!tab) throw new MatchaError('NOT_FOUND', `There is no tab ${id}.`, { next: 'status' });
    return tab;
  }

  async #info(id: string): Promise<TabInfo> {
    const tab = this.#tab(id);
    const { page, status } = tab;
    // One tab that is busy with itself should not hold up a list of all of them.
    tab.title = await soon(
      page.title().catch(() => ''),
      FRAME_MS,
      tab.title,
    );
    const title = quietIn(tab)(hideTokens(tab.title));
    const url = quietAddress(tab, page.url());
    return { tab: id, url, title, ...(status !== undefined && { status }) };
  }

  /** An agent that sees a sign-in page should not have to remember what is in the vault. */
  async #hint(id: string): Promise<void> {
    const tab = this.#tab(id);
    const address = tab.page.url();
    if (tab.hinted === address) return;
    tab.hinted = address;
    const login = (await this.#options.secrets()).find(
      ({ kind, sites }) => kind === 'login' && sites.some((site) => siteCovers(site, address)),
    );
    const asked = login && (await findAsked(tab.page, login.sites).catch(() => undefined));
    const isSignIn = asked?.asks === 'password' || SIGN_IN_PAGE.test(new URL(address).pathname);
    if (login && asked && asked.asks !== 'new password' && isSignIn) {
      const command = commandIn(this.#options.name, `sign-in ${login.name} ${id}`);
      tab.notices.push(`You have a login for this page: matcha ${command}`);
    }
  }

  /** Reads the page, and keeps it to compare with later. */
  async #remember(tab: Tab): Promise<string[]> {
    const open = () => tab.page.evaluateHandle(() => globalThis);
    // The first one can go away right then. The next one is there after that.
    const page = await open().catch(open);
    await this.#rememberPasswords(tab.page);
    const lines = await this.#read(tab.page);
    // Again: a password may have been filled in while we were reading.
    await this.#rememberPasswords(tab.page);
    await tab.seen?.page.dispose().catch(() => {});
    tab.seen = { page, lines, at: placeOf(tab.page.url()) };
    return lines;
  }

  async #read(page: Page): Promise<string[]> {
    return tidy(hideTokens(await outlineOf(page)), page.url());
  }

  async #visit(id: string, address: string): Promise<void> {
    const tab = this.#tab(id);
    const { page } = tab;
    await tab.loading.leave();
    await tab.loading.watch();
    // Sent back to the same sign-in page? Then the hint is news again.
    tab.hinted = undefined;
    await tab.device.catch(() => {});
    try {
      await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    } catch (error) {
      throw new MatchaError('SITE_CHANGED', `The page did not load. ${firstLine(error)}`);
    }
    await settle(tab);
    if (placeOf(address) !== placeOf(page.url())) {
      tab.notices.push(`You asked for ${hideTokens(address)}, but the site sent you here.`);
    }
  }

  async #find(page: Page, ref: string): Promise<Locator> {
    if (!/^(f\d+)?e\d+$/.test(ref)) throw new MatchaError('BAD_INPUT', 'A ref looks like e3.');
    const found = page.locator(`aria-ref=${ref}`);
    if ((await found.count().catch(() => 0)) !== 1) throw stale(ref);
    return found;
  }

  /** The page itself, or the one inside it that a ref like f1e3 is in. */
  async #frameOf(page: Page, ref: string | undefined): Promise<Frame> {
    if (!ref?.startsWith('f')) return page.mainFrame();
    const element = await (await this.#find(page, ref)).elementHandle({ timeout: ACT_MS });
    return (await element?.ownerFrame()) ?? page.mainFrame();
  }

  async #rememberPasswords(page: Page): Promise<void> {
    const read = async (frame: Frame) => {
      const fields = await frame.locator('input[type=password]').all();
      return Promise.all(fields.map((field) => field.inputValue({ timeout: 500 }).catch(() => '')));
    };
    // A page inside this one can be stuck for ever, and then it has nothing to read either.
    const all = await Promise.all(
      framesOf(page).map((frame) => soon(read(frame), FRAME_MS, []).catch(() => [])),
    );
    for (const value of all.flat()) if (value.length >= SHORTEST_SECRET) this.#typed.add(value);
  }
}

/** Where an element lives: its own frame first, then every frame around it. */
async function addressesOf(field: ElementHandle): Promise<string[]> {
  const addresses: string[] = [];
  for (let at = await field.ownerFrame(); at; at = at.parentFrame()) addresses.push(at.url());
  return addresses.length > 0 ? addresses : ['about:blank'];
}

/** The one rule for every secret: it only goes to its own sites. */
function checkUse({ name, sites }: Secret, addresses: string[]): void {
  for (const address of addresses) {
    if (sites.some((site) => siteCovers(site, address))) continue;
    const host = URL.parse(address)?.hostname || '<host>';
    throw new MatchaError(
      'NOT_ALLOWED',
      `${name} may only be used on ${sites.join(', ')}, over https.`,
      { next: `ask yes "why ${host} needs ${name}" --name ${name} --site ${host}` },
    );
  }
}

/** Some sites have one small box for each digit, and move on by themselves. */
async function putCode(field: ElementHandle, code: string): Promise<void> {
  if ((await field.getAttribute('maxlength')) === '1') {
    await field.focus();
    await field.type(code, { delay: 20 });
    return;
  }
  await field.fill(code, { timeout: ACT_MS }).catch(() => {
    throw new MatchaError('BAD_INPUT', 'That is not a field that can be filled.');
  });
}

/** What happened when signing in did not work out, and the best thing to do about it. */
function explain(
  { name, sites }: Secret,
  tab: string,
  did: string[],
  stopped: Progress['stopped'],
): Pick<SignedIn, 'problem' | 'next'> {
  if (!stopped && did.length === 0) {
    return { problem: 'Nothing here asks for a login. Maybe you are signed in already.' };
  }
  if (!stopped) {
    if (did.some((step) => step !== 'user name')) return {};
    return { problem: `The page took the user name of ${name}, but then asked for nothing.` };
  }
  if (stopped.why === 'new password') {
    return { problem: 'This page is for making an account or a new password, not for signing in.' };
  }
  if (stopped.why !== 'missing') {
    const what =
      stopped.why === 'says no'
        ? 'The page seems to say that it did not work. Read it first.'
        : `The page asks for the ${stopped.asks} again, so it was not accepted.`;
    return {
      problem: `${what} Do not keep trying: sites lock accounts for that.`,
      next: `ask help "Sign in to ${name}" --tab ${tab}`,
    };
  }
  const { asks } = stopped;
  const next: Record<string, string> = {
    code: `ask help "Type the code for ${name}" --tab ${tab}`,
    password: `ask secret "The password for ${name}" --name ${name} --site ${sites[0]}`,
    'user name': `look ${tab} --actions`,
  };
  return { problem: `The page asks for a ${asks}, and ${name} has none.`, next: next[asks] };
}

/** Some sites keep your login in the tab itself, and Chromium forgets that on restart. */
const readStorage = (page: Page) =>
  page
    .evaluate(() => (sessionStorage.length > 0 ? { ...sessionStorage } : undefined))
    .catch(() => undefined) as Promise<Record<string, string> | undefined>;

async function putStorage(page: Page, url: string, storage: Record<string, string>) {
  await openBlank(page, url, LOAD_MS);
  await page.evaluate((all) => Object.assign(sessionStorage, all), storage);
}

const opens = (tab: string) => `A new tab opened: ${tab}`;

/** What a tab may say. While a new secret is on show there, nothing that looks like one gets out. */
const quietIn = (tab: Tab) => (text: string) => (tab.private ? hideRandom(text) : text);

/** In an address every part counts by itself, or all of it would look like one long key. */
const quietAddress = (tab: Tab, url: string) => hideTokens(url).replace(/[^/?#&=]+/g, quietIn(tab));

/** What happened since the last time. Pages write a part of it, so each is only one line. */
const newsOf = (tab: Tab): string[] =>
  tab.notices.splice(0).map((one) => quietIn(tab)(one.replaceAll(/\s+/g, ' ').trim()));

/** Errors say what is on the page too. */
async function quietly<T>(tab: Tab, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!tab.private || !(error instanceof MatchaError)) throw error;
    const { code, message, next, cause } = error;
    throw new MatchaError(code, hideRandom(message), { next, cause });
  }
}

const stale = (ref: string) =>
  new MatchaError('REF_STALE', `${ref} is not on the page any more. Look at the tab again.`);

/**
 * Text is put in all at once, and some pages only notice a key: a table that filters while you
 * type, a button that waits for a password. Shift is one that types nothing and moves nothing.
 */
const hearKey = (page: Page) => page.keyboard.press('Shift').catch(() => {});

/** Gives a page time to finish. When that is not enough, the agent hears it. */
async function settle({ loading, notices }: Tab, isPatient = false): Promise<void> {
  const still = 'The page was still loading, so there may be more. Look again in a moment.';
  const isQuiet = await loading.settle(SETTLE_MS, { isPatient });
  if (!isQuiet && !loading.isAway && !notices.includes(still)) notices.push(still);
}

/** Runs inside the page. */
function kindOfThing(element: Element): Kind {
  if (element.matches('select')) return 'list';
  if (element.matches('input[type=checkbox], input[type=radio]')) {
    return (element as HTMLInputElement).checked ? 'on' : 'off';
  }
  const checked = element.getAttribute('aria-checked');
  if (checked !== null) return checked === 'true' ? 'on' : 'off';
  const isField = element.matches('input:not([readonly]), textarea:not([readonly])');
  if (isField || (element as HTMLElement).isContentEditable) return 'field';
  return element.matches('[aria-haspopup]:not([aria-haspopup=false]), [aria-expanded]')
    ? 'menu'
    : 'button';
}

/** An address without what sites like to add or drop. */
function placeOf(address: string): string {
  const { host, pathname } = new URL(address);
  return host.replace(/^www\./, '') + pathname.replace(/\/$/, '');
}

/** What it gives, or `otherwise` when that takes too long. */
const soon = <T>(work: Promise<T>, ms: number, otherwise: T) =>
  Promise.race([work, sleep(ms, otherwise)]);

/** Some of Chromium's own boxes take every click, and are not in the page. So wiggle the mouse. */
async function hears(page: Page): Promise<boolean> {
  const heard = framesOf(page).map((frame) =>
    frame
      .evaluate(
        (ms) =>
          new Promise<boolean>((resolve) => {
            addEventListener('mousemove', () => resolve(true), { capture: true, once: true });
            setTimeout(resolve, ms, false);
          }),
        WIGGLE_MS,
      )
      // It is moving to another page, so it did hear us.
      .catch(() => true)
      .then((isHeard) => isHeard || Promise.reject(new Error('Nothing.'))),
  );
  const first = Promise.any(heard).catch(() => false);
  for (const at of [3, 4, 5, 6]) {
    await page.mouse.move(at, at);
    if (await Promise.race([first, sleep(WIGGLE_MS / 5, false)])) return true;
  }
  return soon(first, WIGGLE_MS, false);
}

/** Explains why an action could not happen, without Playwright's long logs. */
async function use(ref: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (error instanceof MatchaError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const covered = /<([^>]{1,80})>.* intercepts pointer events/.exec(message)?.[1];
    if (covered) throw new MatchaError('BAD_INPUT', `${ref} is covered by something: <${covered}>`);
    const why = /not an? <(input|select)>|not a <select>|Element is not an/.test(message)
      ? 'It is the wrong kind of thing for that. "type" is for fields, "choose" for drop-down lists, and "click" for the rest.'
      : /not enabled/.test(message)
        ? 'It is switched off.'
        : /not visible|outside of the viewport/.test(message)
          ? 'It can not be seen.'
          : firstLine(error);
    throw new MatchaError('BAD_INPUT', `Could not use ${ref}. ${why}`);
  }
}

const isEqual = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True while the page we looked at has not been replaced by another. */
const isStillOpen = (page: Page, seen: JSHandle) =>
  page.evaluate((window) => window === globalThis, seen).catch(() => false);

/** Playwright's errors carry long logs with page content. The first line is enough. */
const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
