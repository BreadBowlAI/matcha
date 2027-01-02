import { setTimeout as sleep } from 'node:timers/promises';
import {
  askAtCheck,
  BOT_CHECK,
  BREAK,
  boxesIn,
  type Censor,
  type Extra,
  findNamed,
  type Held,
  hide,
  hideTokens,
  inPlaceOf,
  isBotCheck,
  type KeyOnPage,
  type Look,
  noTab,
  type Only,
  type Scope,
  type Target,
  tidy,
  type Use,
  type Veil,
  type WorkedOut,
  withExtras,
  withoutFrames,
  withoutImages,
} from '@matcha/core';
import {
  type Asking,
  dataFrom,
  type Field,
  isItsOwn,
  isLent,
  isLentThere,
  isPage,
  methods,
  type Once,
  PageWords,
  type Place,
  restOf,
  textOf,
  waysFrom,
  waysIn,
  whereIs,
  withAlong,
  writeAsking,
} from '@matcha/manifest';
import { commandIn, MatchaError, type RequestInfo, sameSite, type TabInfo } from '@matcha/protocol';
import type { ElementHandle, Frame, JSHandle, Page, Request, Response } from 'playwright-core';
import { behindBox, openBox } from './cover.ts';
import { countDrawings } from './drawings.ts';
import type { Rest } from './form.ts';
import { ACT_MS } from './hands.ts';
import {
  FRAME_MS,
  fileIn,
  frameOf,
  framesOf,
  hasData,
  isMeasure,
  Loading,
  outlineOf,
  soon,
} from './loading.ts';
import { addressOf, deafen, otherAt } from './others.ts';
import { PasskeyDevice } from './passkeys.ts';
import { moveMouse } from './pointing.ts';
import { addressesOf, type Secrets } from './secrets.ts';
import { sentIn } from './sent.ts';
import { steady } from './steady.ts';
import { Trail } from './trail.ts';
import type { Shown } from './unnamed.ts';
import { shownFields } from './uploading.ts';
import { type About, sentPlaces, stepFor, type Touched } from './written.ts';

export const LOAD_MS = 20_000;
/** The longest we watch a page after an action before saying what changed. */
const SETTLE_MS = 3_000;
/** A page where nothing moved for this long will not bring what is missing any more. */
export const STILL_MS = 1_500;
/** How long a page has to send what it was sending, when its tab is closed. */
const SEND_MS = 5_000;
const LEAVE_MS = 300;
const MOST_REQUESTS = 300;
/** Where a text is in one answer. The first ones are the best ones. */
const MOST_PLACES = 3;
/** Only the last things that a page did can be what someone just did there. */
const MOST_LOOKED = 80;
/** Of the links to data on a page. */
const MOST_LINKED = 3;
/** Bigger answers are not what a page shows. */
const MOST_DATA = 5_000_000;
/** Some answers never end: the site keeps them open, to say more when there is news. */
const [STREAM_MS, PAGE_MS] = [3_000, 10_000];
/** For a page that has not shown yet what someone wants to keep. */
const SLOW_MS = 15_000;
/** A page is not worth much as a question when it takes longer than that. */
const AGAIN_MS = 20_000;
/** Enough to see what is in an answer. */
const MOST_WAYS = 20;
/** A page can have many texts that look like a key. The first ones are enough to say what to do. */
const MOST_TOLD = 5;

interface Options {
  /** What the agent calls the environment that it is in. */
  name: string;
  id: string;
  page: Page;
  secrets: Secrets;
  censor: Censor;
  from?: Tab | undefined;
  /** Requests have a number of their own in the whole environment. */
  nextRequest: () => number;
  /** What a new tab asked its site for before anyone could listen. */
  early?: Request[];
  /** Its browser has one, also when nobody sees it. */
  hasWindow?: boolean | undefined;
}

type ToHide = Awaited<ReturnType<Secrets['toHide']>>;

/** Chromium says that a page is given up a moment before it says what for. */
const ELSEWHERE_MS = 100;

/** So often it looks again when a page goes on right then. */
const READS = 3;
/** Nothing was done since then, so whoever looks for the next thing looks at the same page. */
const SAME_MS = 50;

/** Not what nobody sees: that can be the number of the thing itself. */
const filledIn = () =>
  [...document.querySelectorAll('input, textarea')].flatMap((one) => {
    const field = one as HTMLInputElement;
    return /^(?:hidden|password|file|checkbox|radio|submit|button)$/.test(field.type) ||
      !field.value
      ? []
      : field.value;
  });

/** Of all its forms, as a browser would send them now. Nobody has to know what the passwords are. */
const inForms = () =>
  [...document.forms].flatMap((form) => {
    const hidden = [...form.querySelectorAll('[type=password]')].map((one) =>
      one.getAttribute('name'),
    );
    return [...new FormData(form)].flatMap(([name, value]): [string, string][] =>
      typeof value === 'string' && !hidden.includes(name) ? [[name, value]] : [],
    );
  });

/** What it takes to ask something again, without the page. */
interface Again {
  ask: (step: Asking) => Promise<{ status: number; text: string; url: string }>;
  /** What a page says in words, as data. These texts have to be in it, if they are on the page. */
  elements: (html: string, url: string, texts: string[]) => Promise<object>;
  /** The form on a page that has these names in it, with what the site has filled in. */
  form: (html: string, url: string, names: string[]) => Promise<Field[]>;
  /** All that a browser would send for the form on this page that goes to that address. */
  untouched: (page: Fresh, to: string, names: string[]) => Promise<Rest | undefined>;
  /** Someone knows already that this is the answer. */
  isSure: boolean;
}

const plainOf = (url: string) => url.replace(/#.*/s, '');

/** Is it the same page? Some only note something at the end of their address, like that they were sent. */
function isStillAt(first: string, now: string): boolean {
  const [before, after] = [new URL(first), new URL(now)];
  if (before.origin + before.pathname !== after.origin + after.pathname) return false;
  const names = [...before.searchParams.keys()];
  const textOf = (name: string, { searchParams }: URL) => searchParams.getAll(name).join('\n');
  // Without anything there, what comes can say which one it shows.
  return names.length > 0
    ? names.every((name) => textOf(name, before) === textOf(name, after))
    : after.search === '';
}

/** A page as its site gave it. */
export interface Fresh {
  html: string;
  url: string;
}

interface Asked {
  /** Like r12. */
  id: string;
  /** The page that made it. When it opens a page, that is the new one. */
  from: string;
  /** What the tab showed then. */
  on: string;
  /** The page did it by itself, so opening that page does it too. */
  byItself: boolean;
  /** After how many things that were done in this tab. */
  turn: number;
  request: Request;
  response?: Response;
  /** For what was sent: the page that it was sent from, before anyone did something there. */
  fresh?: Promise<Fresh | undefined> | undefined;
  /** What the fields of the page had in them before anyone did something there. */
  began?: Promise<string[]> | undefined;
  /** All that was in its forms then. */
  first?: Promise<[string, string][]> | undefined;
  /** What someone had done on that page before. */
  touched?: Omit<Touched, 'first'> | undefined;
}

/** Something on a page that can be pressed, filled in or looked at. */
export type Thing = ElementHandle<HTMLElement | SVGElement>;

/** One tab: its page, what the agent saw of it, and what was done there. */
export class Tab {
  readonly id: string;
  readonly page: Page;
  readonly notices: string[] = [];
  readonly loading: Loading;
  readonly trail = new Trail();
  readonly device: Promise<PasskeyDevice>;
  readonly requests: Asked[] = [];
  /** What the agent last saw, and which page that was. */
  seen: { page: JSHandle; lines: string[]; at: string } | undefined;
  /** What the page kept for itself when it was last saved. */
  storage: Record<string, string> | undefined;
  /** The tab that opened this one, if one did. */
  readonly from: Tab | undefined;
  /** A tab that this one opened, and that nobody looked at yet. */
  opened: Tab | undefined;
  /** The page asked for a file since the last time that someone did something there. */
  wantsFile = false;
  /** A program has it, and sees only what is on its own sites. */
  #only: Only | undefined;
  /** Whose pages are not deaf in here, when it is for some sites only. */
  #hearing: string[] | undefined;
  /** What makes the others hear again. */
  #deaf: Promise<(() => Promise<void>) | undefined> = Promise.resolve(undefined);
  /** The other sites that had a page inside of this one, when it was read for that program. */
  #others: string[] = [];
  /** The address we already said "you have a login for this" about. */
  hinted: string | undefined;
  readonly #name: string;
  readonly #hasWindow: boolean;
  readonly #secrets: Secrets;
  readonly #censor: Censor;
  /** Secrets that nobody was told about yet. */
  #found: { number: string; isSure: boolean }[] = [];
  #fresh: Asked['fresh'];
  #began: Asked['began'];
  /** What was in its forms before anyone did something there. */
  #first: Promise<[string, string][]> = Promise.resolve([]);
  /** Its page as text, a moment ago. To read a big one takes longer than all else that a step does. */
  #drawn: { text: string; at: number } | undefined;
  /** The names of the fields that someone filled in or picked on this page, also when it was like that already. */
  readonly #set = new Set<string>();
  /** For each thing that was done here: could it have set something that nobody can name? */
  #odd: boolean[] = [];
  #status: number | undefined;
  /** The one before, for when what comes is not a page. */
  #oldStatus: number | undefined;
  /** The last one that it told us. */
  #title = '';

  constructor(options: Options) {
    const { name, id, page, from, secrets, censor, nextRequest, early = [] } = options;
    this.#name = name;
    this.#hasWindow = options.hasWindow ?? false;
    this.id = id;
    this.page = page;
    this.from = from;
    this.#secrets = secrets;
    this.#censor = censor;
    const { notices, requests } = this;
    this.loading = new Loading(page, (news) => notices.push(news));
    this.device = PasskeyDevice.plugIn(page.context(), page);
    // It is only missed when a passkey is needed, and then the error comes up again.
    this.device.catch(() => {});

    page.on('framenavigated', () => this.stir());
    page.on('crash', () => notices.push('The page crashed. Go to an address to start again.'));
    // Chromium would open a box to pick one from, that nobody sees here.
    page.on('filechooser', () => {
      this.wantsFile = true;
    });
    page.on('dialog', async (dialog) => {
      const [kind, says] = [dialog.type(), dialog.message()];
      const box = kind === 'alert' ? 'an alert' : `a ${kind}`;
      // The page stands still until it is gone, so this is the one that says it.
      const from = [page.url()];
      const safe = await secrets
        .newIn([says])
        .then(async (keys) => {
          this.#tell(await secrets.number(keys.map((key) => ({ ...key, from }))));
          return secrets.censored(secrets.quiet(says), this.addresses);
        })
        .catch(() => '…');
      notices.push(`The page showed ${box} and it was dismissed: ${safe}`);
      await dialog.dismiss().catch(() => {});
    });
    const isPage = (request: Request) =>
      request.isNavigationRequest() && frameOf(request) === page.mainFrame();
    const asked = (request: Request) => {
      const from = request.isNavigationRequest() ? request.url() : page.url();
      const byItself = this.loading.isNew && request.resourceType() !== 'ping';
      const { turn } = this.loading;
      const on = page.url();
      // The last thing that was done is what has sent it.
      const touched = { names: [...this.#set], isSure: !this.#odd.slice(0, -1).includes(true) };
      const its = isSent(request)
        ? { fresh: this.#fresh, began: this.#began, first: this.#first, touched }
        : {};
      requests.push({ id: `r${nextRequest()}`, from, on, byItself, turn, request, ...its });
      if (isPage(request)) {
        this.#set.clear();
        this.#odd = [];
      }
      if (isPicture(request)) censor.sawImage(from, request.url());
      if (requests.length > MOST_REQUESTS) {
        // Pictures and scripts are the first to go. The page and its data came before most of them.
        const least = requests.findIndex((one) => !hasData(one.request));
        requests.splice(Math.max(0, least), 1);
      }
    };
    const answered = (response: Response) => {
      const request = response.request();
      const made = requests.find((item) => item.request === request);
      if (made) made.response = response;
      if (!isPage(request)) return;
      if (!request.redirectedFrom()) this.#oldStatus = this.#status;
      this.#status = response.status();
    };
    page.on('request', asked);
    page.on('response', answered);
    for (const request of early) {
      asked(request);
      request.response().then(
        (response) => response && answered(response),
        () => {},
      );
    }
    page.on('requestfailed', (request) => {
      // Like when a file came of it. The page from before is still there then.
      if (!isPage(request)) return;
      this.#status = this.#oldStatus;
      // And nobody knows any more what was done on it.
      this.#odd = [true, true];
    });
  }

  /**
   * Call this before something is done. A page with a form says what was in it at first, and a browser forgets
   * that page when the form is sent.
   */
  keepFresh(): void {
    if (!this.loading.isNew) return;
    const filled = this.page.evaluate(filledIn).catch(() => []);
    this.#began = soon(filled, FRAME_MS, []);
    const first = this.page.evaluate(inForms).catch(() => []);
    this.#first = soon(first, FRAME_MS, []);
    const isIt = ({ request, response }: Asked) =>
      response?.ok() && request.isNavigationRequest() && frameOf(request) === this.page.mainFrame();
    const response = this.requests.findLast(isIt)?.response;
    const { 'content-length': size = 0 } = response?.headers() ?? {};
    this.#fresh =
      response && Number(size) <= MOST_DATA
        ? response.text().then(
            (html) => (/<form\b/i.test(html) ? { html, url: response.url() } : undefined),
            () => undefined,
          )
        : undefined;
  }

  /** Call this before something is done with this thing, or somewhere on the page. */
  async touch(ref?: string): Promise<void> {
    const { field, isKnown } = (ref && (await this.ask(ref, touchedBy).catch(() => {}))) || {};
    if (field) this.#set.add(field);
    this.#odd.push(!isKnown);
  }

  /** Waits until its site has what the page was sending. Asking for something can't be cut short. */
  async sent(): Promise<void> {
    const isSending = () =>
      this.requests.some(
        ({ request, response }) => !response && !request.failure() && request.method() !== 'GET',
      );
    // Some pages send in another way, that nobody can see.
    await sleep(LEAVE_MS);
    for (const end = Date.now() + SEND_MS; isSending() && Date.now() < end; ) await sleep(LEAVE_MS);
  }

  /** Its page and those inside it, or as many of them as are for the program that has this tab. */
  get frames(): Frame[] {
    return framesOf(this.page).filter(this.isItsFrame);
  }

  readonly isItsFrame = (frame: Frame): boolean =>
    !this.#limits?.isStrict || this.isIts(addressOf(frame));

  /** Of its page, and of those inside it. */
  get addresses(): string[] {
    return framesOf(this.page).map((frame) => frame.url());
  }

  /** What the manifests hide of what it shows now. */
  get veil(): Veil {
    return this.#censor.at(this.addresses);
  }

  /** The page as text, without what the manifests hide. */
  async #outline(files: Extra[] = [], { isSoon = false } = {}): Promise<string> {
    const before = this.addresses;
    const known = isSoon && this.#drawn && Date.now() - this.#drawn.at < SAME_MS;
    const text = (known && this.#drawn?.text) || (await this.#read());
    if (!known) this.#drawn = { text, at: Date.now() };
    const outline = text && withExtras(text, 'button', files, { isWhole: true });
    // Another page could have taken its place meanwhile, also inside this one.
    return this.#secrets.censored(outline, [...before, ...this.addresses]);
  }

  /** All of it, or as much as is for the program that has this tab. */
  async #read(): Promise<string> {
    const only = this.#limits;
    if (!only?.isStrict) {
      const text = await outlineOf(this.page);
      return this.isIts() ? text : '';
    }
    // A page can go to another site and back while it is read. So it has to be the same one before and after that.
    for (let tries = 0; tries < READS && this.isIts(); tries++) {
      const page = await this.page.evaluateHandle(() => globalThis);
      try {
        const text = await outlineOf(this.page);
        const others = await this.#othersIn(text);
        if ((await this.#isStill(page)) && this.isIts()) return withoutFrames(text, others);
      } finally {
        await page.dispose().catch(() => {});
      }
    }
    return '';
  }

  /** The pages inside this one that are from other sites, as a ref begins there, like "f2". */
  async #othersIn(text: string): Promise<(frame: string) => boolean> {
    const first = new Map(
      [...text.matchAll(/\[ref=((f\d+)e\d+)\]/g)].map(([, ref, frame]) => [frame, ref]),
    );
    const own = new Set<string | undefined>();
    const others = new Set<string>();
    for (const [frame, ref] of first) {
      const address = await this.#addressOf(ref).catch(() => undefined);
      if (address === undefined) continue;
      if (this.isIts(address)) own.add(frame);
      else others.add(new URL(address).host);
    }
    this.#others = [...others];
    return (frame) => !own.has(frame);
  }

  /** Where this thing is. One without an address of its own belongs to the page that made it. */
  async #addressOf(ref = ''): Promise<string | undefined> {
    const thing = await this.#hold(ref);
    try {
      const from = await addressesOf(thing);
      // It is still there, so its page did not go anywhere meanwhile.
      await thing.evaluate(() => {});
      return from.find((one) => /^https?:/.test(one));
    } finally {
      await thing.dispose().catch(() => {});
    }
  }

  get only(): Only | undefined {
    return this.#only;
  }

  /** Gives it to a program. */
  async isFor(only: Only | undefined): Promise<void> {
    this.#only = only;
    await this.arrange();
  }

  /** Call this before anyone does something here. The program that had it can be done by now. */
  async arrange(): Promise<void> {
    const sites = this.#limits?.isStrict ? this.#limits.sites : undefined;
    if (sites !== this.#hearing) {
      this.#hearing = sites;
      this.#deaf = this.#deaf.then(async (hear) => {
        await hear?.();
        return sites && deafen(this.page, sites);
      });
    }
    await this.#deaf;
  }

  get #limits(): Only | undefined {
    return this.#only?.isOver ? undefined : this.#only;
  }

  /** Is this address for whoever has this tab? */
  isIts(address = this.page.url()): boolean {
    return this.#limits?.sites.some((site) => isItsOwn(site, address)) ?? true;
  }

  /** Call this right before anything is done there. `at` is where, when it goes to whatever is there. */
  async mustBeIts(at?: Parameters<typeof otherAt>[1]): Promise<void> {
    const only = this.#limits;
    if (!only) return;
    const isIts = (address: string) => this.isIts(address);
    const here = this.page.url();
    const inside = isIts(here) && at && only.isStrict && (await otherAt(this.page, at, isIts));
    const other = isIts(here) ? inside : here;
    if (other === undefined || other === false) return;
    const where = URL.parse(other)?.host || 'an empty page';
    const what = inside
      ? `That would go to a page of ${where} inside this one`
      : `This is ${where} now`;
    throw new MatchaError(
      'SITE_CHANGED',
      `${what}, and this is only for ${only.sites.join(' and ')}.`,
    );
  }

  /** Something was done there, or will be right now. So the page has to be read again. */
  stir(): void {
    this.#drawn = undefined;
  }

  /** Waits until its page can be asked something. */
  async ready(): Promise<void> {
    this.#check();
    await this.loading.arrive();
    await this.loading.wake();
  }

  #check(): void {
    if (this.page.isClosed()) throw noTab(this.id);
  }

  async info(): Promise<TabInfo> {
    this.#check();
    // One tab that is busy with itself should not hold up a list of all of them.
    this.#title = await soon(
      this.page.title().catch(() => ''),
      FRAME_MS,
      this.#title,
    );
    const status = this.#status;
    return this.#secrets.about({
      ...{ tab: this.id, url: this.page.url(), title: this.#title },
      ...(status !== undefined && { status }),
    });
  }

  async visit(address: string): Promise<void> {
    const { page } = this;
    let isElsewhere = false;
    const follow = (request: Request) => {
      const isPage = request.isNavigationRequest() && frameOf(request) === page.mainFrame();
      const isFirst = isPage && !request.redirectedFrom();
      isElsewhere ||= isFirst && placeOf(request.url()) !== placeOf(address);
    };
    const isPage = await this.#load(async (how) => {
      page.on('request', follow);
      try {
        await page.goto(address, how);
      } catch (error) {
        // The page from before went somewhere by itself, like with a form that it still wanted to send. That
        // is not where someone wants to go now.
        const isInTheWay = /ERR_ABORTED|interrupted by another navigation/.test(String(error));
        // That it went somewhere can be heard a little after that.
        if (isInTheWay && !isElsewhere) await sleep(ELSEWHERE_MS);
        if (!isElsewhere) throw error;
        await page.goto(address, how);
      } finally {
        page.off('request', follow);
      }
    });
    if (isPage && placeOf(address) !== placeOf(page.url())) {
      this.notices.push(`You asked for ${hideTokens(address)}, but the site sent you here.`);
    }
  }

  /** The same page once more. */
  async again(): Promise<void> {
    if (this.isAnswer) {
      throw new MatchaError(
        'NOT_SUPPORTED',
        `${this.id} shows the answer to a form, and loading it again would send that twice.`,
        { next: `look ${this.id}` },
      );
    }
    await this.#load((how) => this.page.reload(how));
  }

  /** What it shows is the answer to something that was sent. Asking for it again would send it again. */
  get isAnswer(): boolean {
    const page = this.page.mainFrame();
    const last = this.requests.findLast(
      ({ request }) => request.isNavigationRequest() && frameOf(request) === page,
    );
    return (last?.request.method() ?? 'GET') !== 'GET';
  }

  /** Says if a page came, and not a file. */
  async #load(
    work: (how: { waitUntil: 'domcontentloaded'; timeout: number }) => Promise<unknown>,
  ): Promise<boolean> {
    await this.loading.leave();
    await this.loading.watch();
    // Sent back to the same sign-in page? Then the hint is news again.
    this.hinted = undefined;
    await this.device.catch(() => {});
    let isPage = true;
    try {
      await steady(() => work({ waitUntil: 'domcontentloaded', timeout: LOAD_MS }));
    } catch (error) {
      // The tab stays where it was, and has the file.
      isPage = !isDownload(error);
      if (isPage) {
        throw new MatchaError('SITE_CHANGED', `The page did not load. ${firstLine(error)}`);
      }
    }
    await this.settle();
    return isPage;
  }

  async back(): Promise<void> {
    await this.loading.leave();
    await this.loading.watch();
    await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    await this.settle();
  }

  async look(): Promise<Look> {
    const { page, loading } = this;
    await this.ready();
    await page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    let lines: string[];
    let info: TabInfo;
    let times = 0;
    do {
      if (loading.movedOn) {
        await this.settle();
        await loading.arrive(0);
      }
      lines = await this.remember();
      info = await this.info();
      // It can go on to another page meanwhile, and that one counts. Some never stop doing that.
    } while (loading.movedOn && ++times < 3);
    await this.#secrets.hint(this);
    return {
      ...info,
      lines: this.#secrets.quiet(lines),
      hidden: [],
      notices: [
        ...(isBotCheck(await page.title().catch(() => ''), page.url()) ? [this.#atCheck()] : []),
        ...(await this.#saysMore()),
        ...this.news(),
      ],
    };
  }

  #atCheck(): string {
    const ask = commandIn(this.#name, askAtCheck(this.page.url(), this.id));
    return [
      BOT_CHECK,
      !this.#hasWindow &&
        'Many of these stop every browser without a window. With Xvfb on this computer, this one has a window that nobody sees.',
      `Use another site, or let a person do it: matcha ${ask}`,
    ]
      .filter(Boolean)
      .join(' ');
  }

  /** What nobody could know from the text: that this is a file, or that there is a chart. */
  async #saysMore(): Promise<string[]> {
    const say = (command: string) => `matcha ${commandIn(this.#name, command)}`;
    const file = await fileIn(this.page);
    if (file && !file.hasText) {
      const [save, see] = [say(`download ${this.id}`), say(`screenshot ${this.id}`)];
      return [
        `This tab shows a file (${file.kind}), and not a page. To save it: ${save}. To see it: ${see}`,
      ];
    }
    const count = await countDrawings(this.frames);
    if (count === 0) return [];
    const see = say(`screenshot ${this.id} d1`);
    return [
      count === 1
        ? `There is a drawing here, like a chart or a map. Its text says little. To see it: ${see}`
        : `There are ${count} drawings here, like charts or maps. Their text says little. To see the first: ${see}`,
    ];
  }

  async wait(
    text: string,
    ms: number,
    { givesUp = false }: { givesUp?: boolean } = {},
  ): Promise<TabInfo & { found: boolean; isStill?: boolean }> {
    const deadline = Date.now() + ms;
    const wanted = text.toLowerCase();
    for (;;) {
      await this.loading.wake();
      const read = this.loading.isAway ? [] : await this.#linesOf().catch(() => []);
      await this.mustBeIts();
      // Hide first. Otherwise "found" would let someone guess a secret letter by letter.
      const { value } = hide(read, await this.#secrets.toHide());
      const found = this.#secrets.quiet(value).some((line) => line.toLowerCase().includes(wanted));
      const isStill = givesUp && !found && (await this.loading.isDone(STILL_MS));
      if (found || isStill || Date.now() >= deadline) {
        return { ...(await this.info()), found, ...(isStill && { isStill }) };
      }
      await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
    }
  }

  /** Finds something by its name, and waits this long for it to show up. `pick` is for open lists. */
  async find(
    name: string,
    use: Use | 'pick',
    ms: number,
    { not = [], inside }: Scope = {},
  ): Promise<Target> {
    await this.ready();
    const end = Date.now() + ms;
    let isMoved = false;
    for (let nth = 0; ; nth += 1) {
      if (nth > 1) await sleep(100);
      // Hide first. Otherwise a name that is found would tell what a secret is.
      const outline = await this.#outline([], { isSoon: nth === 0 }).catch(() => '');
      await this.mustBeIts();
      const { value } = hide(outline, await this.#secrets.toHide());
      const page = this.#secrets.quiet(value);
      let found = findNamed(page, name, use, { not, inside });
      if ('many' in found) {
        const { refs } = found;
        const things = refs.map((ref) => this.page.locator(`aria-ref=${ref}`));
        const isBehind = await behindBox(this.page, things);
        const behind = refs.filter((_, at) => isBehind[at]);
        if (behind.length < refs.length) {
          found = findNamed(page, name, use, { not: [...not, ...behind], inside });
        }
      }
      if ('ref' in found) {
        // It came after the last look, and only what was seen can be compared and learned.
        if (!this.seen?.lines.some((line) => line.includes(`[${found.ref}]`))) {
          await this.remember();
        }
        const about = await this.ask(found.ref, heldBy).catch((error: unknown) => {
          // Some pages draw it anew all the time.
          if (!isStale(error) || Date.now() > end + ACT_MS) throw error;
        });
        // It went away right then, and there may be another one in its place.
        if (!about) continue;
        const { picked, field, ...held } = about;
        if (use === 'set' && field) this.#set.add(field);
        if (!picked) return { ...found, ...held };
        const { value } = hide(picked, await this.#secrets.toHide());
        return { ...found, ...held, picked: value.map((one) => this.#secrets.quiet(one)) };
      }
      if ('many' in found) return found;
      if ('isAway' in found && !isMoved) {
        isMoved = true;
        await moveMouse(this.page).catch(() => {});
        continue;
      }
      const isStill = (await this.loading.idleFor()) > STILL_MS;
      if (isStill || Date.now() >= end) {
        const others = this.#limits && this.#others.length > 0 && { others: this.#others };
        return { ...found, ...(isStill && { isStill }), ...others };
      }
    }
  }

  /** Reads the page, and keeps it to compare with later. */
  async remember(): Promise<string[]> {
    const open = () => this.page.evaluateHandle(() => globalThis);
    // The first one can go away right then. The next one is there after that.
    const page = await open().catch(open);
    const [files] = await Promise.all([this.#fields(), this.#secrets.rememberPasswords(this.page)]);
    const lines = await this.#linesOf(files, page);
    // Again: a password may have been filled in while we were reading.
    await this.#secrets.rememberPasswords(this.page);
    await this.seen?.page.dispose().catch(() => {});
    this.seen = { page, lines, at: placeOf(this.page.url()) };
    return lines;
  }

  async #fields(): Promise<Extra[]> {
    const { frames } = this;
    const fields = await shownFields(frames);
    // One of them can be somewhere else by now.
    return frames.every(this.isItsFrame) ? fields : [];
  }

  /** With the page as it was before this, the new secrets on it get a number. */
  async #linesOf(files: Extra[] = [], page?: JSHandle): Promise<string[]> {
    const outline = await this.#outline(files);
    // Often it is at the very end, and a long page is cut before that.
    const first = await openBox(this.page, boxesIn(outline));
    if (page) {
      // Its address can be seen, so what is in there is no secret.
      this.#secrets.knows(this.page.url().replace(/[?#].*/, ''));
      this.#tell(await this.#secrets.numberOn(outline, (keys) => this.#placed(keys, page)));
    }
    const safe = await this.#hideInLines(hideTokens(outline));
    return tidy(safe, this.page.url(), { first, show: this.#secrets.say });
  }

  /** A key can go over several lines. Once those are apart, nobody would see that it is one. */
  async #hideInLines(outline: string): Promise<string> {
    if (!outline.includes(BREAK)) return outline;
    const known = await this.#secrets.toHide();
    // Those with a name first. What only looks like a key can be a part of one.
    const safe = (line: string) => this.#secrets.quiet(hide(line, known).value);
    const lines = outline.split('\n').map((line) => (line.includes(BREAK) ? safe(line) : line));
    return lines.join('\n');
  }

  /** A secret may only ever go back to its own site, so find out where each one is. */
  async #placed(keys: KeyOnPage[], page: JSHandle): Promise<Shown[]> {
    if (keys.length === 0) return [];
    const url = this.page.url();
    // Another page could have taken its place while we were reading, also inside this one.
    const here = (await this.#isStill(page)) ? [url] : [];
    const inside = async (ref: string) => {
      const thing = await this.thing(ref);
      const from = await addressesOf(thing);
      await thing.evaluate(() => {});
      return from;
    };
    return Promise.all(
      keys.map(async ({ frame, ...key }) => ({
        ...key,
        from: frame === undefined ? here : await inside(frame).catch(() => []),
      })),
    );
  }

  /** Says once what got a number. */
  #tell(all: { number: string; isNew: boolean; isSure: boolean }[]): void {
    this.#found.push(...all.filter(({ isNew }) => isNew));
  }

  /** Finds the secrets on it now, also those that only show. For a picture, where nobody can. */
  async findSecrets(): Promise<void> {
    const page = await this.page.evaluateHandle(() => globalThis);
    try {
      await this.#linesOf([], page);
      const url = this.page.url();
      const text = await this.page.innerText('body', { timeout: ACT_MS }).catch(() => '');
      const from = (await this.#isStill(page)) ? [url] : [];
      this.#tell(await this.#secrets.numberInSight(text, from));
    } finally {
      await page.dispose().catch(() => {});
    }
  }

  /** True while the page we looked at has not been replaced by another. */
  async isSame(): Promise<boolean> {
    return this.seen ? this.#isStill(this.seen.page) : false;
  }

  #isStill(page: JSHandle): Promise<boolean> {
    return this.page.evaluate((window) => window === globalThis, page).catch(() => false);
  }

  /**
   * What a ref points at. It stays that one thing, on that one page. A moment later the same ref can be something on
   * the next page there, and that can be one of another site.
   */
  async thing(ref: string): Promise<Thing> {
    if (!/^(f\d+)?e\d+$/.test(ref)) throw new MatchaError('BAD_INPUT', 'A ref looks like e3.');
    await this.mustBeIts();
    const thing = await this.#hold(ref);
    const only = this.#limits;
    const frame = only?.isStrict
      ? await thing.ownerFrame().catch(() => null)
      : this.page.mainFrame();
    if (only && !(frame && this.isIts(addressOf(frame)))) {
      await thing.dispose().catch(() => {});
      throw stale(ref);
    }
    return thing;
  }

  /** The same, whoever has this tab. */
  async #hold(ref: string): Promise<Thing> {
    const all = await this.page
      .locator(`aria-ref=${ref}`)
      .elementHandles()
      .catch(() => []);
    const [thing] = all as Thing[];
    if (!thing || all.length > 1) throw stale(ref);
    return thing;
  }

  /** Asks the page about a thing. */
  async ask<T>(ref: string, question: (element: Element) => T): Promise<T> {
    const thing = await this.thing(ref);
    try {
      return (await thing.evaluate(question)) as T;
    } catch (error) {
      // The whole page can go away at any moment in here. Then this one did too, and says so.
      await this.isThere(ref);
      throw error;
    } finally {
      await thing.dispose().catch(() => {});
    }
  }

  /** Fails when it is not there any more. */
  async isThere(ref: string): Promise<void> {
    await (await this.thing(ref)).dispose().catch(() => {});
  }

  /** The page itself, or the one inside it that a ref like f1e3 is in. */
  async frameOf(ref: string | undefined): Promise<Frame> {
    if (!ref?.startsWith('f')) return this.page.mainFrame();
    return (await (await this.thing(ref)).ownerFrame()) ?? this.page.mainFrame();
  }

  /** Gives the page time to finish. When that is not enough, the agent hears it. */
  async settle(isPatient = false): Promise<void> {
    const still = 'The page was still loading, so there may be more. Look again in a moment.';
    const isQuiet = await this.loading.settle(SETTLE_MS, { isPatient });
    if (!isQuiet && !this.loading.isAway && !this.notices.includes(still)) this.notices.push(still);
  }

  quietAddress(url = this.page.url()): string {
    return this.#secrets.quietAddress(url);
  }

  /** What happened since the last time. Pages write a part of it, so each is only one line. */
  news(): string[] {
    const said = this.notices.splice(0).map((one) => one.replaceAll(/\s+/g, ' ').trim());
    const found = this.#found.splice(0);
    const first = (found.find(({ isSure }) => isSure) ?? found[0])?.number;
    if (!first) return said;
    const more = found.length > MOST_TOLD ? ` and ${found.length - MOST_TOLD} more` : '';
    const names = found.slice(0, MOST_TOLD).map(({ number }) => number);
    const say = (command: string) => `matcha ${commandIn(this.#name, command)}`;
    const id = found.find(({ isSure }) => !isSure)?.number;
    const save = say(`secret save ${first} <name>`);
    return [
      ...said,
      (found.length === 1
        ? `This looks like a secret, so it is hidden: ${first}. To save it: ${save}`
        : `These look like secrets, so they are hidden: ${names.join(', ')}${more}. To save one, like ${first}: ${save}`) +
        (id ? `. If ${id} is only an id, to see it: ${say(`show ${id}`)}` : ''),
    ];
  }

  /** Takes something back that is not news any more. */
  unsay(notice: string): void {
    const at = this.notices.indexOf(notice);
    if (at >= 0) this.notices.splice(at, 1);
  }

  async html(ref: string): Promise<{ inside: string[]; html: string }> {
    await this.ready();
    await this.#secrets.rememberPasswords(this.page);
    const thing = await this.thing(ref);
    const from = await addressesOf(thing);
    const found = await thing.evaluate((thing) => {
      const element = thing as Element;
      const inside: string[] = [];
      for (let at = element.parentElement; at; at = at.parentElement) {
        const names = [at.id && `#${at.id}`, ...[...at.classList].map((name) => `.${name}`)];
        inside.unshift(at.localName + names.join(''));
      }
      return { inside, html: element.outerHTML };
    });
    // Where things lead and how they look is full of ids.
    const isHidden = this.#censor.at(from).hides('image');
    const all = isHidden ? withoutImages(found.html) : found.html;
    const parts = all.split(/(\s(?:href|src|srcset|action|class|style)="[^"]*")/);
    const texts = parts.filter((_, at) => at % 2 === 0);
    const keys = await this.#secrets.newIn(texts);
    await this.#secrets.number(keys.map((key) => ({ ...key, from })));
    // All at once is much quicker than one by one.
    const safe = this.#secrets.quiet(texts);
    const html = parts.map((part, at) => (at % 2 ? part : safe[at / 2])).join('');
    return { ...found, html };
  }

  /** `elements` makes data of a page that has none. */
  async network(find?: string, elements?: Again['elements']): Promise<RequestInfo[]> {
    const list = await this.#secrets.toHide();
    return Promise.all(
      this.requests.map(async (made) => {
        const info = this.#infoOf(made, list);
        if (!find) return info;
        const { id, request } = made;
        const hide = (data: string) => this.#hideIn(data, made);
        const [found, sent] = await Promise.all([
          this.#placesIn(made, find, elements).catch(() => []),
          hasData(request) ? sentPlaces(request, find, { hide }).catch(() => []) : [],
        ]);
        // A like sends no words. Only its address says what it is.
        const isIt = isSent(request) && info.url.toLowerCase().includes(find.toLowerCase());
        if (found.length + sent.length === 0 && !isIt) return info;
        const written = (places: Place[]) =>
          places.slice(0, MOST_PLACES).map(({ path, ...place }) => ({
            ...{ path: textOf(path), ...place },
          }));
        return {
          ...info,
          ...(found.length > 0 && { found: written(found) }),
          ...(sent.length > 0 && { sent: written(sent) }),
          // What it sends says how to do it. What comes back is then good to know too.
          ...((sent.length > 0 || isIt) && { gave: await this.#gaveBack(id) }),
          ...inCode(await this.#stepFor(made, found)),
        };
      }),
    );
  }

  /** One request with all that came back for it, and how to do it again when it has changed something. */
  async requestOf(id: string): Promise<RequestInfo & { body: string }> {
    const body = await this.body(id);
    const made = this.#requestCalled(id);
    const info = this.#infoOf(made, await this.#secrets.toHide());
    return { ...info, ...(isSent(made.request) && inCode(await this.#stepFor(made))), body };
  }

  /**
   * Works out how a site can be asked for what this page shows, or told what was changed here, from what
   * someone typed for it.
   */
  async workOut(
    values: Record<string, string>,
    seen: Record<string, string>,
    again: Again,
  ): Promise<WorkedOut> {
    const isQuiet = await this.loading.settle(SETTLE_MS);
    const worked = await this.#workOut(values, seen, again);
    if (isQuiet || worked.ways.length > 0) return worked;
    // What it is about can still be on the way.
    await this.loading.settle(SLOW_MS);
    return this.#workOut(values, seen, again);
  }

  async #workOut(
    values: Record<string, string>,
    seen: Record<string, string>,
    { ask, elements, form, untouched, isSure }: Again,
  ): Promise<WorkedOut> {
    const { url, lines, notices } = await this.look();
    const { host } = new URL(url);
    const made = this.requests.filter(({ request, response, byItself }) => {
      const status = response?.status() ?? 0;
      // A question that was sent on to another address is answered there.
      const isOver = isSent(request) || !request.redirectedTo();
      const isDone = status > 0 && status < 400 && isOver;
      // What the page sent when it opened is not something that anyone did there.
      const isDoing = isSent(request) && !byItself && request.resourceType() !== 'ping';
      return isDone && (hasData(request) || isDoing) && !isMeasure(request.url());
    });
    const allIn = async (text: string, url: string) => {
      const data = dataFrom(text);
      if (!isPage(text)) return data;
      const said = await elements(text, url, Object.values(seen)).catch(() => ({}));
      return { ...said, ...(data as object) };
    };
    const refused: WorkedOut['refused'] = this.requests.flatMap(({ id, request, response }) => {
      const status = response?.status() ?? 0;
      if (status < 400 || !hasData(request) || !says(request, values)) return [];
      return [{ request: id, why: `The site answered ${status}.` }];
    });
    // What goes to others only counts when it is about this.
    const doings = this.requests
      .filter(({ request, byItself }) => {
        const isDoing = isSent(request) && !byItself && request.resourceType() !== 'ping';
        const isIts = sameSite(hostOf(request.url()), host) || says(request, values);
        return isDoing && isIts && !isMeasure(request.url());
      })
      .filter((one, at, all) => !(onlyLeads(one) && all.slice(0, at).some(sameTurn(one))));
    const about = new Map<string, About>();
    const note = (request: string, told: Awaited<ReturnType<typeof stepFor>>) => {
      if ('kept' in told) about.set(request, told);
    };
    const soonAsked = async (step: Asking) => {
      const late = { status: 504, text: '', url: '' };
      return soon(ask(step), AGAIN_MS, late);
    };
    /** The page that something was sent from, the way it is there for the next one who opens it. */
    const formOf = async (request: string, names: string[]): Promise<Field[]> => {
      const address = this.#requestCalled(request).on;
      const page = await soonAsked({ do: 'get', address, fields: {}, headers: {} });
      if (page.status >= 400 || !isPage(page.text)) return [];
      return form(page.text, page.url, names);
    };
    const again = async (step: Asking, request: string) => {
      const made = this.#requestCalled(request);
      const whole = (address: string) => new URL(address, made.from).href;
      const { status, text, url } = await soonAsked({
        ...withAlong(step, (one) =>
          isLent(one) && 'page' in one ? { page: whole(one.page) } : one,
        ),
        address: whole(step.address),
      });
      if (status === 504) throw new MatchaError('SITE_CHANGED', 'It does not answer in time.');
      return status < 400 ? allIn(await this.#hideIn(text, made), url) : undefined;
    };
    // Some pages ask a lot, and what they asked first can still be the one.
    const isLikely = ({ request }: Asked) =>
      request.resourceType() === 'document' || says(request, values);
    const late = new Set(made.slice(-MOST_LOOKED));
    const all = await Promise.all(
      made
        .filter((one) => late.has(one) || isLikely(one))
        .map(async (one): Promise<Once | undefined> => {
          const { id, request, turn } = one;
          const told = await this.#stepFor(this.#beginOf(one), [], { untouched });
          const step = 'step' in told ? told.step : undefined;
          note(id, told);
          const isHere = sameSite(hostOf(request.url()), host) || (step && isLentThere(step));
          if (!step || !isHere) {
            const why = 'why_not' in told ? told.why_not : `It is for ${hostOf(request.url())}.`;
            if (says(request, values)) refused.push({ request: id, why });
            return undefined;
          }
          if (step.do === 'send') return { request: id, step, turn, from: one.on };
          const { 'content-length': size = 0 } = one.response?.headers() ?? {};
          let isGone = false;
          const body = this.body(id).catch(() => {
            isGone = true;
            return '';
          });
          const ms = request.resourceType() === 'document' ? PAGE_MS : STREAM_MS;
          const text = Number(size) > MOST_DATA ? '' : await soon(body, ms, '');
          // A browser forgets what a page said when it goes to the next one.
          const data =
            isGone && says(request, values)
              ? await again(step, id).catch(() => undefined)
              : await allIn(text, request.url());
          return { request: id, step, turn, data };
        }),
    );
    const found = all.filter((one) => one !== undefined);
    const linked = await Promise.all(
      this.#linkedData(found, url, values).map(async ({ request, step }): Promise<Once[]> => {
        const data = await again(step, request).catch(() => undefined);
        return typeof data === 'object' ? [{ request, step, data }] : [];
      }),
    );
    const known = [...linked.flat(), ...found];
    const page = new PageWords(lines, { url });
    const asForm = async (request: string) => {
      const made = this.#beginOf(this.#requestCalled(request));
      const told = await this.#stepFor(made, [], { untouched, isForm: true });
      if (!('step' in told) || told.step.do !== 'send') return undefined;
      note(request, told);
      return told.step;
    };
    const ways = await waysFrom(known, page, values, again, seen, { formOf, asForm, isSure });
    const isUnsaid = (text: string) => !/^\S*\/\/?\S+$/.test(text) && !page.find(page.said(text));
    const unsaid = Object.keys(seen).filter((name) => isUnsaid(seen[name] ?? ''));
    // Many pages keep a draft while someone fills them in, or say now and then that someone is there. When all that
    // was set goes along in the last one, that is the one that counts.
    const last = doings.at(-1);
    const isDraft = (one: Asked) => {
      const set = last && one !== last && about.get(last.id)?.set;
      return set && (one.turn < last.turn || !says(one.request, set));
    };
    const begun = doings.filter((one) => !isDraft(one));
    const sent = begun.map(({ id }) => id);
    const began = Object.fromEntries(
      await Promise.all(begun.map(async (one) => [one.id, (await one.began) ?? []] as const)),
    );
    const isForm = (id: string) =>
      ways.ways.some(({ requests, steps }) => {
        const last = steps.at(-1);
        return requests.at(-1) === id && last && 'body' in last && restOf(last) !== undefined;
      });
    const its = <Name extends 'kept' | 'lists' | 'filled'>(what: Name) =>
      Object.fromEntries(
        [...about].flatMap(([id, { [what]: one }]) => (isForm(id) && one ? [[id, one]] : [])),
      );
    const forms = { kept: its('kept'), lists: its('lists'), filled: its('filled') };
    return { url, notices, refused, sent, ...forms, began, unsaid, ...ways };
  }

  /** Some pages say where all of it is as data. When what was asked for is in that address, it is about that. */
  #linkedData(found: Once[], url: string, values: Record<string, string>) {
    const { origin, host } = new URL(url);
    const asked = Object.values(values).map((value) => value.toLowerCase());
    const isIts = (address: string) =>
      asked.length > 0 &&
      sameSite(hostOf(address), host) &&
      asked.every((value) =>
        [value, encodeURIComponent(value)].some((one) => address.toLowerCase().includes(one)),
      );
    const isKnown = (address: string) =>
      this.requests.some(({ request }) => request.url() === address);
    return found
      .flatMap(({ request, data }) => {
        const links = (data as { '@data'?: { '@href': string }[] } | undefined)?.['@data'] ?? [];
        return links.map((link) => ({ request, address: link['@href'] }));
      })
      .filter(({ address }) => isIts(address) && !isKnown(address))
      .slice(0, MOST_LINKED)
      .map(({ request, address }) => {
        const short = address.startsWith(`${origin}/`) ? address.slice(origin.length) : address;
        return { request, step: { do: 'get' as const, address: short, fields: {}, headers: {} } };
      });
  }

  /** What was asked at first, when a host has sent someone on to another address of its own. */
  #beginOf(made: Asked): Asked {
    let first = made;
    for (let from = made.request.redirectedFrom(); from; from = from.redirectedFrom()) {
      const before = this.requests.find(({ request }) => request === from);
      // Without a page nobody can follow it to another host.
      const isIts = hostOf(from.url()) === hostOf(made.request.url());
      if (before && !isSent(from) && isIts) first = before;
    }
    return first;
  }

  #infoOf({ id, from, request, response }: Asked, list: ToHide): RequestInfo {
    const safe = () => {
      try {
        const veil = this.#censor.at([from]);
        if (isPicture(request) && veil.hides('image')) return inPlaceOf('image');
        return veil.hide(hide(this.quietAddress(request.url()), list).value).value;
      } catch {
        // The manifest of a site that this tab was on before can't be read.
        return '[hidden]';
      }
    };
    return {
      ...{ request: id, method: request.method(), url: safe() },
      ...{ type: request.resourceType(), status: response?.status() ?? 0 },
    };
  }

  async #stepFor(
    made: Asked,
    places: Place[] = [],
    { untouched, isForm }: Partial<Pick<Again, 'untouched'>> & { isForm?: boolean } = {},
  ) {
    const { request } = made;
    const cookies = await this.page.context().cookies(request.url());
    const hideIn = (data: string) => this.#hideIn(data, made);
    const list = await this.#secrets.toHide();
    const veil = this.#censor.at([made.from]);
    const quiet = (url: string) => veil.hide(hide(this.quietAddress(url), list).value).value;
    const others = this.requests.filter((one) => one.byItself);
    return stepFor(made, places, {
      ...{ cookies, hide: hideIn, quiet, others, isForm },
      touched: made.touched && { ...made.touched, first: (await made.first) ?? [] },
      untouched: async (names) => {
        const fresh = untouched && (await made.fresh);
        // Some sites show another page without loading one, and then this is not the one with the form.
        if (!fresh || !isStillAt(fresh.url, made.on)) return undefined;
        const form = await untouched(fresh, request.url(), names).catch(() => undefined);
        return form && { pairs: form.pairs, page: plainOf(fresh.url) };
      },
    });
  }

  /** Where in an answer a text is. Never in what is hidden there, so nobody can find it by guessing. */
  async #placesIn(
    { id, request, response }: Asked,
    text: string,
    elements?: Again['elements'],
  ): Promise<Place[]> {
    if (!response?.ok() || !hasData(request)) return [];
    const whole = await response.text();
    if (whereIs(dataFrom(whole), text).length > 0) {
      return whereIs(dataFrom(await this.body(id)), text);
    }
    if (!elements || request.resourceType() !== 'document' || !isPage(whole)) return [];
    return whereIs(await elements(await this.body(id), response.url(), [text]), text);
  }

  /** The ways to what is in an answer, to read some of it. */
  async #gaveBack(id: string): Promise<string[]> {
    const data = dataFrom(await this.body(id).catch(() => ''));
    const { ways, more } = waysIn(data, MOST_WAYS);
    return more > 0 ? [...ways, `and ${more} more`] : ways;
  }

  #requestCalled(id: string): Asked {
    const found = this.requests.find((item) => item.id === id);
    if (found) return found;
    throw new MatchaError('NOT_FOUND', `There is no request ${id}.`, {
      next: `network ${this.id}`,
    });
  }

  /** The page that the site led on to when this was sent. Undefined when it did not. */
  async landed(id: string): Promise<{ url: string; html: string } | undefined> {
    let last = this.#requestCalled(id).request;
    for (let next = last.redirectedTo(); next; next = last.redirectedTo()) last = next;
    if (!last.redirectedFrom()) return undefined;
    const html = await (await last.response())?.text().catch(() => undefined);
    return html && isPage(html) ? { url: last.url(), html } : undefined;
  }

  /** What the site answered. */
  async body(id: string): Promise<string> {
    const found = this.#requestCalled(id);
    const { response } = found;
    if (!response) throw new MatchaError('NOT_FOUND', `Nothing has come back for ${id}.`);
    if (hasNothing(response)) return '';
    const type = response.headers()['content-type'] ?? '';
    if (type && !/json|text|javascript|xml/.test(type)) {
      throw new MatchaError('NOT_SUPPORTED', `${id} is not text. It is ${type}.`);
    }
    const body = await response.text().catch(() => undefined);
    if (!type && body && NO_TEXT.test(body)) {
      const problem = `${id} is not text, and the site does not say what it is.`;
      throw new MatchaError('NOT_SUPPORTED', problem);
    }
    if (body === undefined) {
      const problem = `The answer to ${id} is gone, because its page is closed.`;
      if (isSent(found.request)) {
        // Going there again could change it again. What it sent is still known.
        const { pathname } = new URL(this.quietAddress(found.request.url()));
        const next = `network ${this.id} --find ${pathname}`;
        throw new MatchaError('NOT_FOUND', problem, { next });
      }
      throw new MatchaError(
        'NOT_FOUND',
        `${problem} Go there again, then use the newest request.`,
        { next: `go ${this.id} ${this.quietAddress(found.from)}` },
      );
    }
    return this.#hideIn(body, found);
  }

  /** Takes out of what went over the line what an agent may not see. */
  async #hideIn(data: string, { request, from }: Asked): Promise<string> {
    await this.#secrets.rememberPasswords(this.page);
    const url = request.url();
    // A page can ask others too, and then nobody can tell whose secret it is.
    const isOwn = sameSite(hostOf(url), hostOf(from));
    const safe = await this.#secrets.hideIn(data, isOwn ? [url] : []);
    return this.#secrets.censored(safe, [url, from]);
  }
}

export const opens = (tab: string) => `A new tab opened: ${tab}`;

/** The step the way that a manifest has it. */
const inCode = (told: Awaited<ReturnType<typeof stepFor>>) =>
  'step' in told ? { step: writeAsking(told.step) } : told;

/** Is all of this somewhere in what was asked or sent? */
function says(request: Request, values: Record<string, string>): boolean {
  const all = Object.values(values);
  const sent = `${request.url()}\n${sentIn(request) ?? ''}`.replaceAll('+', ' ').toLowerCase();
  const isIn = (text: string) =>
    [text, encodeURIComponent(text)].some((one) => sent.includes(one.toLowerCase()));
  return all.length > 0 && all.every(isIn);
}

/** What is left of a picture or a packed file, when it is read as text. */
const NO_TEXT = /[\0\ufffd]/;

/** It says so itself, or it only says where to go. */
const hasNothing = (response: Response) =>
  [204, 205, 301, 302, 303, 307, 308].includes(response.status());

/** Does it tell the site something? */
/**
 * Some pages send something, and then a form with nothing in it that only takes the browser on: its own
 * address says where to, and that is where the answer leads.
 */
function onlyLeads({ request, response }: Asked): boolean {
  const { location } = response?.headers() ?? {};
  if (request.resourceType() !== 'document' || request.postData() || !location) return false;
  const { origin, search } = new URL(request.url());
  return [...new URLSearchParams(search).values()].includes(location.replace(origin, ''));
}
const sameTurn =
  ({ turn }: Asked) =>
  (other: Asked) =>
    other.turn === turn;

const isSent = (request: Request) => methods.some((one) => one === request.method());

const isPicture = (request: Request) => /^(?:image|media)$/.test(request.resourceType());

export const isStale = (error: unknown): boolean =>
  error instanceof MatchaError && error.code === 'REF_STALE';

export const stale = (ref: string) =>
  new MatchaError('REF_STALE', `${ref} is not on the page any more. Look at the tab again.`);

/** Going to the address of a file does not lead anywhere, and that is how Playwright says so. */
export const isDownload = (error: unknown) => /Download is starting/.test(String(error));

const hostOf = (address: string) => URL.parse(address)?.host ?? '';

/** An address without what sites like to add or drop. */
export function placeOf(address: string): string {
  const { host, pathname } = new URL(address);
  return host.replace(/^www\./, '') + pathname.replace(/\/$/, '');
}

/** Playwright's errors carry long logs with page content. The first line is enough. */
export const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/** Runs inside the page. Is it a field that its form has a name for? Or does it only show more of the page? */
function touchedBy(element: Element): { field: string | undefined; isKnown: boolean } {
  const field = element instanceof HTMLOptionElement ? element.closest('select') : element;
  const isField = field?.matches('input[name], select[name], textarea[name], button[name]');
  // What comes of pressing a button is more than that it was pressed.
  const isButton = field?.matches('button, [type=button], [type=submit], [type=image]');
  const shows = element.closest('[role=tab], a[href^="#"]:not([href="#"]), summary');
  return {
    field: (isField && field?.getAttribute('name')) || undefined,
    isKnown: shows !== null || (isField === true && !isButton),
  };
}

/** Runs inside the page. `field` is what its form calls it. */
function heldBy(element: Element): Held & { field?: string } {
  const list = element instanceof HTMLOptionElement ? element.closest('select') : null;
  const name = (list ?? element).getAttribute('name');
  const field = name && (list ?? element).matches('input, select, textarea') ? { field: name } : {};
  if (element instanceof HTMLSelectElement) {
    const picked = [...element.selectedOptions].map((one) => one.label.trim());
    return { is: 'list', picked, ...field };
  }
  if (element.matches('input[type=checkbox], input[type=radio]')) {
    return { is: (element as HTMLInputElement).checked ? 'on' : 'off', ...field };
  }
  // Where several can be picked, pressing one again takes it away.
  if (element instanceof HTMLOptionElement && list?.multiple) {
    return { is: element.selected ? 'on' : 'off', ...field };
  }
  const isOneOfMany = element.closest('[role=option]')?.closest('[aria-multiselectable=true]');
  const checked = element.getAttribute(isOneOfMany ? 'aria-selected' : 'aria-checked');
  if (checked !== null) return { is: checked === 'true' ? 'on' : 'off' };
  if (element.matches('input:not([readonly]), textarea:not([readonly])')) {
    return { is: 'field', isEmpty: (element as HTMLInputElement).value === '', ...field };
  }
  if ((element as HTMLElement).isContentEditable) {
    return { is: 'field', isEmpty: !element.textContent?.trim() };
  }
  const opens = element.matches('[aria-haspopup]:not([aria-haspopup=false]), [aria-expanded]');
  return { is: opens ? 'menu' : 'button' };
}
