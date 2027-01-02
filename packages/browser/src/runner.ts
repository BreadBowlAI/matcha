import { rm } from 'node:fs/promises';
import type { PageKind, SiteMap, Step } from '@matcha/blanks';
import type {
  Change,
  DataAnswer,
  Downloaded,
  Found,
  Glance,
  Hand,
  Judging,
  Landed,
  Look,
  Only,
  Picture,
  Runner,
  Secret,
  SendAnswer,
  SignedIn,
  Target,
  Taught,
  ToHide,
  Unhidden,
  Use,
  Visit,
  Watched,
  WebAnswer,
  WebRequest,
  WorkedOut,
} from '@matcha/core';
import { Censor, hideTokens, isBotCheck, isTab, noTab, tableIn } from '@matcha/core';
import { askApi, checkAddress } from '@matcha/courier';
import {
  type Asking,
  dataFrom,
  inShort,
  isGroup,
  isPage,
  madeIn,
  nextIn,
  type Picked,
  pagesIn,
  partsIn,
  partsOf,
  pick,
  refusalIn,
  restOf,
  type Sending,
  textsAlong,
  wantedOf,
  whyMissing,
  wordsInPiece,
} from '@matcha/manifest';
import {
  type Action,
  commandIn,
  type EnvInfo,
  type ForPage,
  finishAddress,
  MatchaError,
  type RequestInfo,
  type SecretInfo,
  siteOf,
  type TabInfo,
} from '@matcha/protocol';
import type { BrowserContext, Page, Request } from 'playwright-core';
import { Acting } from './acting.ts';
import type { AskedField } from './fields.ts';
import { Files } from './files.ts';
import { ACT_MS } from './hands.ts';
import { Learning } from './learning.ts';
import { FRAME_MS, frameOf, soon } from './loading.ts';
import { takePicture } from './pictures.ts';
import { newPage, toFront } from './quiet.ts';
import { Reader } from './reader.ts';
import { checkUse, Secrets } from './secrets.ts';
import {
  countState,
  isPartOf,
  newSession,
  putState,
  putStorage,
  readStorage,
  type Session,
  shut,
  takeState,
  writeSession,
} from './session.ts';
import { explain, type Progress, signIn, whyNotIn } from './signing-in.ts';
import { opens, Tab } from './tab.ts';

/** Enough to tell what went wrong. */
const start = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);
const titleIn = (html: string) => /<title[^>]*>([^<]+)/i.exec(html.slice(0, 20_000))?.[1];
const NO_DATA: Picked = { values: {}, rows: [], missing: {} };

/** Requests of tabs that are not there yet. Most tabs take one, or a few that follow each other. */
const MOST_EARLY = 50;

interface Options {
  /** What the agent calls this environment. */
  name: string;
  context: BrowserContext;
  secrets: () => Promise<Secret[]>;
  toHide: () => Promise<ToHide[]>;
  keep: (secret: Secret) => Promise<void>;
  /** What the manifests hide. */
  censor?: Censor;
  /** Where files wait on their way in and out. */
  files: string;
  sessionFile: string;
  /** What was in that file. */
  session: Session;
  allowPrivate: boolean;
  saveEveryMs: number;
  /** Remember what is done here, to learn how to do it again. Off where it should leave no trace. */
  learns: boolean;
  /** Its tabs are in a window, also when nobody sees that one. */
  hasWindow?: boolean;
}

/**
 * Drives one Chromium. Wrap it in `sealed` before giving it to anyone.
 *
 * It opens tabs and remembers them. What happens in one is in the other parts: `Tab` looks,
 * `Acting` does things, `Files` brings files in and out, `Learning` learns pages, `Reader` reads them
 * without a tab, and `Secrets` is the only one that touches a password.
 */
export class ChromiumRunner implements Runner {
  readonly gone: Promise<void>;
  readonly #options: Options;
  readonly #context: BrowserContext;
  readonly #tabs = new Map<string, Tab>();
  /** Tabs from before a restart. Loading them all would keep everyone waiting for pages nobody needs. */
  readonly #asleep = new Map<string, Session['tabs'][number]>();
  readonly #waking = new Map<string, Promise<Tab>>();
  /** Pages of closed tabs that are still sending something. */
  readonly #leaving = new Set<Promise<void>>();
  readonly #secrets: Secrets;
  readonly #censor: Censor;
  readonly #reader: Reader;
  readonly #learning: Learning;
  readonly #acting: Acting;
  readonly #files: Files;
  readonly #timer: NodeJS.Timeout;
  readonly #session: Session;
  /** The empty tab that a window starts with. The next page goes in there. */
  #spare: Page | undefined;
  /** A page that opens in a new tab is asked for before that tab is there. */
  #early: Request[] = [];
  #lastRequest = 0;
  #saving: Promise<void> = Promise.resolve();
  #stopping: Promise<void> | undefined;

  constructor(options: Options) {
    const { name, context, allowPrivate, learns } = options;
    this.#options = options;
    this.#context = context;
    this.#session = options.session;
    for (const tab of options.session.tabs) this.#asleep.set(tab.id, tab);
    if (options.hasWindow) [this.#spare] = context.pages();
    const nextHidden = () => `h${this.#session.nextHidden++}`;
    const censor = options.censor ?? new Censor();
    this.#censor = censor;
    this.#secrets = new Secrets({ ...options, censor, nextHidden });
    this.#reader = new Reader({ context, allowPrivate, secrets: this.#secrets, censor });
    this.#learning = new Learning({
      ...{ reader: this.#reader, secrets: this.#secrets, allowPrivate, learns },
    });
    this.#acting = new Acting({ name, secrets: this.#secrets, learning: this.#learning });
    this.#files = new Files({
      ...{ name, context, folder: options.files, acting: this.#acting, secrets: this.#secrets },
      tabs: () => this.#tabs.values(),
      close: (tab) => this.#shut(tab),
    });
    context.on('request', (request) => {
      if (!request.isNavigationRequest() || frameOf(request)) return;
      this.#early = [...this.#early, request].slice(-MOST_EARLY);
    });
    this.#timer = setInterval(() => void this.#save().catch(() => {}), options.saveEveryMs);
    this.#timer.unref();
    this.gone = new Promise((resolve) => {
      context.once('close', () => {
        clearInterval(this.#timer);
        resolve();
      });
    });
  }

  toHide(): Promise<ToHide[]> {
    return this.#secrets.toHide();
  }

  /** Without what the manifests of these addresses hide. */
  censored<T>(data: T, from: string[]): Promise<T> {
    return this.#secrets.censored(data, from);
  }

  /** Those of a tab and of the pages in it, or none when it is gone. */
  addressesIn(id: string): string[] {
    const asleep = this.#asleep.get(id);
    return this.#tabs.get(id)?.addresses ?? (asleep ? [asleep.url] : []);
  }

  /** Who has this tab, as long as it is for some sites only. */
  onlyIn(id: string): Only | undefined {
    const only = this.#tabs.get(id)?.only;
    return only?.isOver ? undefined : only;
  }

  async tabs(): Promise<TabInfo[]> {
    const asleep = [...this.#asleep.values()].filter(({ id }) => !this.#tabs.has(id));
    const all = await Promise.all([
      ...asleep.map(({ id, url, title = '' }) => this.#secrets.about({ tab: id, url, title })),
      ...[...this.#tabs.values()].map((tab) => tab.info()),
    ]);
    const number = ({ tab }: TabInfo) => Number(tab.slice(1));
    return all.sort((one, other) => number(one) - number(other));
  }

  async #tab(id: string): Promise<Tab> {
    const isWaking = this.#waking.get(id);
    if (isWaking) return isWaking;
    const tab = this.#tabs.get(id);
    if (tab) {
      await tab.arrange();
      return tab;
    }
    const asleep = this.#asleep.get(id);
    if (!asleep) throw noTab(id);
    const waking = this.#wake(asleep).finally(() => this.#waking.delete(id));
    this.#waking.set(id, waking);
    return waking;
  }

  async #wake({ id, url, storage }: Session['tabs'][number]): Promise<Tab> {
    const page = await this.#newPage();
    if (storage) await putStorage(page, url, storage).catch(() => {});
    const tab = this.#adopt(page, id);
    try {
      await tab.visit(url);
      this.#asleep.delete(id);
    } catch {
      tab.notices.push(`Could not reopen ${hideTokens(url)}`);
    }
    return tab;
  }

  async open(url: string, only?: Only): Promise<Look> {
    return this.#inNew(url, async (tab, address) => {
      await tab.isFor(only);
      await tab.visit(address);
      return this.#arrived(tab);
    });
  }

  async #inNew<T>(url: string, work: (tab: Tab, address: string) => Promise<T>): Promise<T> {
    const address = checkAddress(finishAddress(url), this.#options.allowPrivate);
    this.#secrets.knows(address);
    // Of several that are opened at once, the first one asked for has the first number.
    const id = this.#nextTab();
    const tab = this.#adopt(await this.#newPage(), id);
    try {
      return await work(tab, address);
    } catch (error) {
      // The agent never hears of this tab, so don't leave it behind.
      await this.#shut(tab);
      throw error;
    }
  }

  async #newPage(): Promise<Page> {
    const spare = this.#spare;
    this.#spare = undefined;
    return spare && !spare.isClosed() ? spare : newPage(this.#context);
  }

  async #shut(tab: Tab): Promise<void> {
    this.#leave(tab);
    await this.#keepOne();
    await tab.page.close();
  }

  /** A window closes with its last tab, and the browser with its last window. */
  async #keepOne(): Promise<void> {
    if (!this.#options.hasWindow || this.#tabs.size > 0) return;
    this.#spare ??= await newPage(this.#context);
  }

  async go(id: string, url?: string): Promise<Look> {
    const tab = await this.#tab(id);
    if (url === undefined) {
      tab.trail.end();
      await tab.again();
      return this.#arrived(tab);
    }
    const from = tab.page.url();
    const address = checkAddress(finishAddress(url, from), this.#options.allowPrivate);
    this.#secrets.knows(address);
    await tab.visit(address);
    const { host, pathname, search } = new URL(address);
    const isSameSite = host === URL.parse(from)?.host;
    if (isSameSite) tab.trail.add({ do: 'go', to: pathname + search });
    else tab.trail.end();
    return this.#arrived(tab);
  }

  /** Answers first, and takes notes for later after that. Both keep the page busy. */
  async #arrived(tab: Tab): Promise<Look> {
    const seen = await tab.look();
    void this.#learning.arrive(tab);
    return seen;
  }

  async back(id: string): Promise<Look> {
    const tab = await this.#tab(id);
    tab.trail.end();
    await tab.back();
    return tab.look();
  }

  async close(id: string): Promise<void> {
    await this.#waking.get(id)?.catch(() => {});
    const wasAsleep = this.#asleep.delete(id);
    const tab = this.#tabs.get(id);
    if (!tab && !wasAsleep) throw noTab(id);
    if (!tab) return;
    this.#leave(tab);
    await this.#keepOne();
    // Nobody has to wait for that. But a message that is on its way should arrive.
    const leaving = tab.sent().then(() => shut(tab.page));
    this.#leaving.add(leaving);
    void leaving.finally(() => this.#leaving.delete(leaving));
  }

  /** It is not in the list any more, whether its page is still there or not. */
  #leave(tab: Tab): void {
    if (this.#tabs.get(tab.id) !== tab) return;
    const { id, from } = tab;
    this.#tabs.delete(id);
    this.#files.leave(tab, from);
    if (from?.opened !== tab) return;
    // Nobody has looked at it yet, and now there is nothing to see.
    from.opened = undefined;
    from.unsay(opens(id));
  }

  async look(id: string, only?: Only): Promise<Look> {
    const tab = await this.#tab(id);
    if (only) await tab.isFor(only);
    return tab.look();
  }

  async wait(id: string, text: string, ms: number, how: { givesUp?: boolean } = {}) {
    return (await this.#tab(id)).wait(text, ms, how);
  }

  async settle(id: string): Promise<void> {
    await (await this.#tab(id)).settle();
  }

  async find(id: string, name: string, use: Use, ms: number): Promise<Target> {
    return (await this.#tab(id)).find(name, use, ms);
  }

  /** Someone else can be signed in after it. So what a page has lent before is not used any more. */
  async #acts<T>(work: () => Promise<T>): Promise<T> {
    return work().finally(() => this.#reader.forgetLoans());
  }

  async act(id: string, action: Action, more: Parameters<Runner['act']>[2] = {}): Promise<Change> {
    return this.#acts(async () => this.#acting.act(await this.#tab(id), action, more));
  }

  async fill(
    id: string,
    ref: string,
    name: string,
    more: { user?: string | undefined; enter?: boolean; code?: boolean; quick?: boolean } = {},
  ): Promise<Change> {
    return this.#acts(async () => this.#acting.fill(await this.#tab(id), ref, name, more));
  }

  signIn(name: string, given?: string): Promise<SignedIn> {
    return this.#acts(() => this.#signIn(name, given));
  }

  async #signIn(name: string, given?: string): Promise<SignedIn> {
    const login = await this.#secrets.get(name);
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
    const tab = await this.#tab(given ?? (await this.open(login.page ?? '')).tab);
    const { page, loading } = tab;
    const start = page.url();
    checkUse(login, [start]);
    tab.trail.end();

    const put = async (field: AskedField['field'], what: 'password' | 'code') =>
      (await this.#secrets.preparePut(page, field, login, what === 'code' ? 'code' : 'value'))();
    const requests = () => tab.requests.at(-1)?.id;
    const parts = { page, loading, login, put, requests };
    let progress: Progress | undefined;
    if (login.passkeys?.length) {
      const touched = await (await tab.device).touch(login.passkeys, async (answered) => {
        // Making a passkey is not signing in.
        const used = async (ms: number) => (await answered(ms)) === 'used';
        progress = await signIn({ ...parts, answered: used });
      });
      if (touched) await this.#secrets.keepPasskey(name, login, touched);
    } else {
      progress = await signIn(parts);
    }
    const { signed_in = false, did = [], stopped } = progress ?? {};
    const isTaken = stopped?.why === 'not shown';
    if (signed_in || isTaken) {
      const { origin, pathname, host } = new URL(start);
      if (signed_in) {
        this.#session.logins[siteOf(host)] = { secret: name, at: new Date().toISOString() };
      }
      await this.#options.keep({
        ...{ name, kind: 'login', sites: login.sites },
        page: origin + pathname,
      });
    }
    // The hint would only repeat what was just done.
    tab.hinted = page.url();
    return {
      ...{ ...(await tab.look()), signed_in, did, ...explain(login, tab.id, did, stopped) },
      ...(isTaken && { unsure: true }),
    };
  }

  async signedIn(
    id: string,
    name: string,
    { from, isProven, did }: Parameters<Runner['signedIn']>[2],
  ): Promise<SignedIn> {
    const tab = await this.#tab(id);
    const login = await this.#secrets.get(name);
    const url = tab.page.url();
    checkUse(login, [url]);
    const stopped = isProven ? undefined : await whyNotIn(tab.page, from, login.username);
    if (!stopped) {
      const { host } = new URL(url);
      this.#session.logins[siteOf(host)] = { secret: name, at: new Date().toISOString() };
    }
    tab.hinted = url;
    return {
      ...{ ...(await tab.look()), signed_in: !stopped, did },
      ...explain(login, tab.id, did, stopped),
      ...(stopped?.why === 'not shown' && { unsure: true }),
    };
  }

  async save(
    id: string | undefined,
    ref: string,
    how: Parameters<Runner['save']>[2],
  ): Promise<SecretInfo & { letters: number }> {
    const tab = id === undefined ? undefined : await this.#tab(id);
    return this.#secrets.save(tab, ref, how);
  }

  async show(numbers: string[]): Promise<Unhidden[]> {
    return this.#secrets.show(numbers);
  }

  async upload(id: string, place: string, files: ForPage[]): Promise<Change> {
    return this.#files.give(await this.#tab(id), place, files);
  }

  async download(from: string, how: Parameters<Runner['download']>[1]): Promise<Downloaded> {
    if (isTab(from)) return this.#files.take(await this.#tab(from), how);
    return this.#inNew(from, (tab, address) => this.#files.get(tab, address, how));
  }

  async screenshot(id: string, ref?: string) {
    const tab = await this.#tab(id);
    const taken = await takePicture(tab, this.#secrets, ref);
    return { ...(await tab.info()), ...taken, notices: [...taken.notices, ...tab.news()] };
  }

  async request(wanted: WebRequest): Promise<WebAnswer> {
    const url = finishAddress(wanted.url);
    const secrets = await this.#options.secrets();
    this.#secrets.knows([url, ...wanted.headers, wanted.body].join('\n'));
    const answer = await askApi({ ...wanted, url }, secrets, this.#options.allowPrivate);
    return { ...answer, body: await this.#secrets.hideIn(answer.body, [url]) };
  }

  async get({ fields, isWhole, ...wanted }: Omit<Asking, 'do'>, only?: Only): Promise<DataAnswer> {
    this.#secrets.knows([wanted.address, ...textsAlong(wanted)].join('\n'));
    const { text, type, ...answer } = await this.#reader.ask({ ...wanted, only });
    const from = [answer.url, ...pagesIn(wanted)];
    const isNo = answer.status >= 400 || isBotCheck(titleIn(text) ?? '');
    const isNone = isNo || (isWhole && isPage(text));
    const isTable = /\bcsv\b/.test(type);
    const data = isNone
      ? undefined
      : isTable
        ? tableIn(text)
        : await this.#dataIn(text, fields, from);
    if (data === undefined) {
      const instead = await this.#wordsIn(text, from);
      const there = !isNo && isPage(text) ? await this.#partsIn(text, from) : undefined;
      // Whoever wants all of a page gets what there is to ask for. Each line begins with how, so that no page can
      // write one that looks like something that Matcha says.
      if (isWhole && there) {
        return {
          ...answer,
          ...NO_DATA,
          whole: [`(title)  ${instead}`, ...there].join('\n'),
          there,
        };
      }
      return { ...answer, ...NO_DATA, instead, there };
    }
    if (isWhole) return { ...answer, ...NO_DATA, whole: await this.#safeData(data, from) };
    const picked = await this.#pick(data, fields, from);
    const isLost = Object.keys(picked.missing).length === Object.keys(fields).length;
    const there = isLost && isPage(text) ? await this.#partsIn(text, from) : undefined;
    return { ...answer, ...picked, there };
  }

  /** What is on a page, for someone who asked for what is not. That it can't be said is no problem of its own. */
  async #partsIn(text: string, from: string[]): Promise<string[] | undefined> {
    const [url = ''] = from;
    try {
      await this.#secrets.numberIn(text, from.slice(0, 1));
      const [all, forms] = await Promise.all([
        this.#reader.elements(text, url),
        this.#reader.formsOn(text, url),
      ]);
      const parts = partsIn((await this.#safeData(all, from)) as Record<string, unknown>, url);
      return forms ? [...parts, forms] : parts;
    } catch (error) {
      if (error instanceof MatchaError) return undefined;
      throw error;
    }
  }

  /** The data in an answer, and what a page says in words, when someone wants that. `from` is as in `#safeFrom`. */
  async #dataIn(text: string, fields: Asking['fields'], from: string[]): Promise<unknown> {
    const data = dataFrom(text);
    const wanted = wantedOf(fields);
    if (!wanted || !isPage(text)) return data;
    // What is a secret in there is only clear with the words around it, and not from one thing of it.
    await this.#secrets.numberIn(text, from.slice(0, 1));
    const hides = (all: unknown) => this.#safeData(all, from);
    const [url = ''] = from;
    return { ...(data as object), ...(await this.#reader.elements(text, url, { wanted, hides })) };
  }

  async send(
    { fields, isWhole, ...wanted }: Omit<Sending, 'do'>,
    how: Judging = {},
    only?: Only,
  ): Promise<SendAnswer> {
    const named = Object.keys(restOf(wanted)?.fields ?? {});
    this.#secrets.knows([wanted.address, ...named, ...textsAlong(wanted)].join('\n'));
    const { text, hasLed, fate, ...answer } = await this.#reader.send(
      { ...wanted, only },
      how.same,
    );
    const { isKept, ...came } = fate ?? {};
    if (answer.isOther) return { ...answer, ...NO_DATA };
    // Only a form that someone filled in by hand: for one that is learned, others judge what came of it.
    const its = restOf(wanted);
    const isForm = wanted.isOfPage || its?.isSure === true;
    const at = its?.page ?? answer.url;
    const from = [answer.url, ...pagesIn(wanted)];
    // It is sent now. So from here on nothing may sound as if it was not.
    try {
      const isWritten = isPage(text);
      // A key can stand in the title or in the address, and what it is says only all of the page.
      if (isWritten) {
        const names = [titleIn(text) ?? '', answer.url];
        await this.#secrets.numberIn(text, from.slice(0, 1), names);
      }
      const data = await this.#dataIn(text, fields, from);
      const wants = Object.keys(fields).length > 0;
      const isSaid = answer.status >= 400 || isBotCheck(titleIn(text) ?? '');
      const piece =
        hasLed || isSaid || wants || !(isWritten || data === undefined)
          ? undefined
          : await this.#pieceIn(text, answer.url, from);
      if (isSaid || (isWritten && !(wants && data !== undefined))) {
        const landed = hasLed && !isSaid && (await this.#landedOn(text, answer.url, how));
        const instead = await this.#wordsIn(text, from);
        const its = landed
          ? { landed: { ...landed, ...(isKept !== undefined && { isKept }) } }
          : piece && { landed: piece };
        const page = this.#pathOf(answer.url);
        const isOn = came.isTaken || came.leadsOn;
        const whole = isWhole && isOn && { whole: { page, title: instead } };
        return { ...answer, ...NO_DATA, instead, ...its, ...(!isSaid && came), ...whole };
      }
      if (data === undefined) {
        const says = await this.#wordsIn(text, from);
        const its = { ...(says && { says }), ...(piece && { landed: piece }) };
        const whole = isForm && isWhole && { whole: { page: this.#pathOf(at) } };
        return { ...answer, ...NO_DATA, ...its, ...whole, ...(wants && { instead: says }) };
      }
      const refused = isWritten ? undefined : refusalIn(data);
      const picked = wants ? await this.#pick(data, fields, from) : NO_DATA;
      const all = isWhole ? await this.#safeData(data, from) : undefined;
      // Some sites say in their data where the browser should go now, and do not lead there.
      const page = this.#pathOf(nextIn(data, at) ?? at);
      const whole = isWhole && { whole: isForm && isGroup(all) ? { page, ...all } : all };
      // Half a secret is not recognised, so nothing is cut before this.
      const words = refused && start(await this.#safeFrom(from)(refused));
      const about = wants || refused ? undefined : madeIn(data, wanted.body);
      // With their names, because those help to tell what has to be hidden.
      const safe = about && dataFrom(await this.#safeFrom(from)(JSON.stringify(about)));
      const made = safe ? inShort(safe as Record<string, string>) : undefined;
      const its = { ...(words && { refused: words }), ...(made && { made }) };
      return { ...answer, ...picked, ...whole, ...its };
    } catch (error) {
      if (!(error instanceof MatchaError)) throw error;
      return { ...answer, ...NO_DATA, unsure: error.message };
    }
  }

  #pathOf = (address: string) => new URL(this.#secrets.quietAddress(address)).pathname;

  async landed(id: string, request: string, words: string[]): Promise<Landed | undefined> {
    const tab = await this.#tab(id);
    const page = await tab.landed(request);
    if (page) return this.#landedOn(page.html, page.url, { words });
    const text = await tab.body(request);
    const { url } = await tab.info();
    return isPage(text) || dataFrom(text) === undefined
      ? this.#pieceIn(text, url, [url])
      : undefined;
  }

  async #pieceIn(text: string, url: string, from: string[]): Promise<Landed | undefined> {
    const words = text.trim() ? wordsInPiece(await this.#safeFrom(from)(text)) : undefined;
    return words && { url: this.#secrets.quietAddress(url), isSeen: false, words };
  }

  async #landedOn(html: string, url: string, { words = [], sent = [] }: Judging): Promise<Landed> {
    const said = await this.#reader.said(html, url);
    const at = { url: this.#secrets.quietAddress(url), isSeen: said.has(words) };
    return sent.length > 0 ? { ...at, isThere: said.has(sent) } : at;
  }

  /** `from` is where it comes from first, and then the pages that would show it. */
  #safeFrom = (from: string[]) => async (text: string) =>
    this.#secrets.censored(await this.#secrets.hideIn(text, from.slice(0, 1)), from);

  /** What came in place of data, in a few words: the title of a page, or how it begins. */
  async #wordsIn(text: string, from: string[]): Promise<string> {
    const words =
      titleIn(text) ?? text.replaceAll(/<!--.*?-->|<(script|style)\b.*?<\/\1>|<[^>]*>/gis, ' ');
    return start((await this.#safeFrom(from)(words)).replaceAll(/\s+/g, ' ').trim());
  }

  /** With the names that it has there: those help to tell what has to be hidden. */
  async #safeData(data: unknown, from: string[]): Promise<unknown> {
    const rest = dataFrom(await this.#safeFrom(from)(JSON.stringify(data)));
    if (rest !== undefined) return rest;
    const problem =
      'Something in the answer had to be hidden, and the rest makes no sense without it.';
    throw new MatchaError('NOT_SUPPORTED', problem);
  }

  async #pick(data: unknown, fields: Asking['fields'], from: string[]): Promise<Picked> {
    const safe = this.#safeFrom(from);
    // Only what was asked for.
    const rest = await this.#safeData(partsOf(data, Object.values(fields)), from);
    const picked = pick(rest, fields);
    const lost = Object.entries(whyMissing(data, rest, fields));
    const missing = await Promise.all(lost.map(async ([name, why]) => [name, await safe(why)]));
    return { ...picked, missing: Object.fromEntries(missing) };
  }

  #elements = (html: string, url: string, texts: string[]) =>
    this.#reader.elements(html, url, { texts });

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
    return (await this.#tab(id)).html(ref);
  }

  async requests(id: string, find?: string): Promise<RequestInfo[]> {
    return (await this.#tab(id)).network(find, this.#elements);
  }

  async requestOf(id: string, request: string): Promise<RequestInfo & { body: string }> {
    return (await this.#tab(id)).requestOf(request);
  }

  async workOut(
    id: string,
    values: Record<string, string>,
    seen: Record<string, string>,
    isSure = false,
  ): Promise<WorkedOut> {
    return (await this.#tab(id)).workOut(values, seen, {
      ask: (step) => this.#reader.ask(step),
      elements: this.#elements,
      form: (html, url, names) => this.#reader.form(html, url, names),
      untouched: (...args) => this.#reader.untouched(...args),
      isSure,
    });
  }

  async glance(url: string, words: string[]): Promise<Glance> {
    const address = finishAddress(url);
    this.#secrets.knows(address);
    return this.#reader.glance(address, words);
  }

  async read(visit: Visit): Promise<Found> {
    this.#secrets.knows(visit.address);
    return this.#secrets.hideRead(await this.#reader.read(visit));
  }

  async findAgain(kind: PageKind, names: string[], origin: string): Promise<PageKind | undefined> {
    return this.#reader.findAgain(kind, names, origin);
  }

  async teach(id: string, map: SiteMap, told: Record<string, string[]>): Promise<Taught> {
    return this.#learning.teach(await this.#tab(id), map, told);
  }

  async watch(id: string, map: SiteMap): Promise<Watched | undefined> {
    return this.#learning.watch(await this.#tab(id), map);
  }

  async perform(id: string, steps: Step[]): Promise<{ did: string[]; problem?: string }> {
    this.#secrets.knows(steps.map((step) => ('text' in step ? step.text : '')).join('\n'));
    return this.#acts(async () => this.#learning.perform(await this.#tab(id), steps));
  }

  async picture(id: string): Promise<Picture> {
    const tab = await this.#tab(id);
    await tab.ready();
    const image = await tab.page.screenshot({
      type: 'jpeg',
      quality: 65,
      scale: 'css',
      caret: 'initial',
      timeout: ACT_MS,
    });
    const { width, height } = tab.page.viewportSize() ?? { width: 0, height: 0 };
    return { data: image.toString('base64'), width, height };
  }

  hand(id: string, input: Hand): Promise<void> {
    return this.#acts(() => this.#hand(id, input));
  }

  async #hand(id: string, input: Hand): Promise<void> {
    const { page, trail, loading } = await this.#tab(id);
    trail.end();
    loading.isNew = false;
    await toFront(page);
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
    await this.#secrets.rememberPasswords(page);
  }

  /** Brings back the cookies without an end date. Chromium forgets those. */
  async restore(): Promise<void> {
    const { arrived, cookies } = this.#session;
    if (arrived) {
      await putState(this.#context, arrived);
      delete this.#session.arrived;
      await this.#save();
    }
    await this.#context.addCookies(cookies);
    const { front } = this.#session;
    delete this.#session.front;
    // The agent looks there next, so it can load already. Nobody has to wait for it.
    if (front) void this.#tab(front).catch(() => {});
  }

  stop(): Promise<void> {
    this.#stopping ??= (async () => {
      try {
        await this.#save();
        await Promise.all(this.#leaving);
      } finally {
        await this.#context.close();
        await rm(this.#options.files, { recursive: true, force: true }).catch(() => {});
      }
    })();
    return this.#stopping;
  }

  /** One save at a time. */
  #save(): Promise<void> {
    const save = async () => {
      const all = (await this.#context.cookies()) as Session['cookies'];
      const cookies = all.filter((cookie) => cookie.expires === -1);
      const open = [...this.#tabs.values()].filter(({ page }) => /^https?:/.test(page.url()));
      const tabs = await Promise.all(
        open.map(async (tab) => {
          tab.storage = await soon(readStorage(tab.page), FRAME_MS, tab.storage);
          const { id, page, storage } = tab;
          const url = page.url();
          // It can close meanwhile.
          const { title = '' } = (await tab.info().catch(() => undefined)) ?? {};
          return { id, url, title, ...(storage && { storage }) };
        }),
      );
      const awake = new Set(tabs.map(({ id }) => id));
      const asleep = [...this.#asleep.values()].filter(({ id }) => !awake.has(id));
      const session = { ...this.#session, cookies, tabs: [...asleep, ...tabs] };
      await writeSession(this.#options.sessionFile, session);
    };
    this.#saving = this.#saving.catch(() => {}).then(save);
    return this.#saving;
  }

  #nextTab = () => `t${this.#session.nextTab++}`;

  /** `from` is the tab that opened it, if one did. */
  #adopt(page: Page, id: string, from?: Tab): Tab {
    const { name, hasWindow } = this.#options;
    const nextRequest = () => ++this.#lastRequest;
    const early = this.#early.filter((request) => frameOf(request) === page.mainFrame());
    this.#early = this.#early.filter((request) => !early.includes(request));
    const shared = { secrets: this.#secrets, censor: this.#censor, nextRequest };
    const tab = new Tab({ name, id, page, from, ...shared, early, hasWindow });
    // Whoever uses it waits for this.
    tab.isFor(from?.only).catch(() => {});
    this.#tabs.set(id, tab);
    page.on('close', () => this.#leave(tab));
    page.on('framenavigated', (frame) => {
      const { origin } = new URL(frame.url());
      if (frame !== page.mainFrame() || !origin.startsWith('http')) return;
      if (!this.#session.origins.includes(origin)) this.#session.origins.push(origin);
    });
    page.on('popup', (popup) => {
      tab.opened = this.#adopt(popup, this.#nextTab(), tab);
      tab.notices.push(opens(tab.opened.id));
    });
    return tab;
  }
}
