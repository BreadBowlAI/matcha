import { setTimeout as sleep } from 'node:timers/promises';
import { type Extra, type Lines, withExtras, withLines } from '@matcha/core';
import { MatchaError, sameSite } from '@matcha/protocol';
import type { CDPSession, Frame, JSHandle, Page, Request } from 'playwright-core';
import { toFront } from './quiet.ts';
import { LateTexts } from './sent.ts';
import { sayUnsaid } from './unsaid.ts';

const ASKS = ['document', 'xhr', 'fetch'];
const COUNTS = [...ASKS, 'script'];

/** The page itself, and what it asks for. Not how it looks and works. */
export const hasData = (request: Request) =>
  // What a page asks for ahead of time has no kind yet.
  [...ASKS, 'other'].includes(request.resourceType());

/** They count visitors, errors and ads. What a page says never waits for them. */
const MEASURES =
  /(^|\.)(google-analytics|googletagmanager|googlesyndication|googleadservices|doubleclick|adsrvr|criteo|taboola|outbrain|scorecardresearch|quantserve|chartbeat|cloudflareinsights|connect\.facebook|bat\.bing|clarity|hotjar|segment|sentry|sentry-cdn|backtrace|bugsnag|browser-intake-datadoghq|nr-data|newrelic|amplitude|mixpanel|fullstory|hs-analytics|plausible|[mr]\.stripe)\.(com|net|io|org|ms|network)$/;

/** Does it only count visitors, or something like that? */
export const isMeasure = (address: string): boolean => MEASURES.test(new URL(address).hostname);

/**
 * Without a new element for this long, a page is done. Measured on 25 real sites: longer finds
 * nothing more, and with half of it two of them were not finished.
 */
export const QUIET_MS = 100;
/** Nothing at all happened yet. Some pages first wait to see if you type on. */
const START_MS = 350;

interface Settling {
  quiet?: number;
  /** For after typing: suggestions come a moment after the last letter. */
  isPatient?: boolean;
  /** For when something may happen that did not start with "watch". */
  fromNow?: boolean;
}

/** How long a command waits for a site to answer, or for a page that is busy with itself. */
const PATIENCE_MS = 20_000;
/** After this long without any answer, nobody is waiting for it any more. */
const GIVE_UP_MS = 60_000;
/** Someone who leaves does not care what the page was doing. */
const LEAVE_MS = 1_000;
/** A page that answers does so in a fraction of this. */
const BUSY_MS = 100;
const GAVE_UP =
  'The site did not answer for a minute, so Matcha stopped waiting. This is the page from before, but what was done there may have worked.';
const FREED =
  'This page was stuck in its own code, so Matcha stopped that. What was done there may have worked. Open the page again if it does nothing any more.';

const READ_MS = 20_000;
/** Reading takes less than this, unless a page inside the page does not answer. */
const USUAL_READ_MS = 4_000;
const ANSWER_MS = 500;

/** How long a page inside a page may take to answer. */
export const FRAME_MS = 1_000;

/** What it gives, or `otherwise` when that takes too long. */
export const soon = <T>(work: Promise<T>, ms: number, otherwise: T) =>
  Promise.race([work, sleep(ms, otherwise)]);

/**
 * The page itself, and the pages inside it. Not the ones that are still waiting for their site:
 * they have nothing to say, and asking them anything waits for as long as they do.
 */
export const framesOf = (page: Page) => page.frames().filter((frame) => frame.url() !== '');

/**
 * The page as text, the way Chromium tells it to screen readers. Playwright reads the pages
 * inside it too, and gives nothing at all when one of those never answers. So hide it from sight.
 */
export async function outlineOf(page: Page): Promise<string> {
  await sayUnsaid(page);
  const read = await snapshotOf(page);
  // It can get stuck in its own code right after that.
  const texts = Promise.all([linesIn(page), writtenIn(page, read).catch(() => [])]);
  const outline = withLines(read, (await soon(texts, USUAL_READ_MS, [[], []])).flat());
  if (!outline.includes('columnheader')) return outline;
  return withExtras(outline, 'columnheader', await soon(headsIn(page), USUAL_READ_MS, []));
}

async function snapshotOf(page: Page): Promise<string> {
  const read = (timeout: number) => page.ariaSnapshot({ mode: 'ai', timeout });
  const inside = page.frames().filter((frame) => frame !== page.mainFrame());
  if (inside.length === 0) return read(READ_MS);
  await Promise.all(inside.filter((frame) => frame.url() === '').map(hideStuck));
  try {
    return await read(USUAL_READ_MS);
  } catch {
    const answers = await Promise.all(
      inside.map((frame) =>
        Promise.race([frame.evaluate(() => true).catch(() => true), sleep(ANSWER_MS, false)]),
      ),
    );
    await Promise.all(inside.filter((_, at) => !answers[at]).map(hideStuck));
    return read(READ_MS);
  }
}

/** The file that a tab shows, when that is not a web page. Most have no text that can be read. */
export async function fileIn(page: Page): Promise<{ kind: string; hasText: boolean } | undefined> {
  const kind = await page.evaluate(() => document.contentType).catch(() => '');
  if (!kind || kind.includes('html')) return undefined;
  return { kind, hasText: !/^(application\/pdf|image|video|audio)\b/.test(kind) };
}

/** Not known for a page that opens in a new tab. */
export function frameOf(request: Request): Frame | undefined {
  try {
    return request.frame();
  } catch {
    return undefined;
  }
}

/**
 * Lines to Chromium itself: one for the page, and one for each page inside it from another site,
 * because Chromium keeps those apart.
 */
export async function linesTo(page: Page): Promise<{ frame: Frame; line: CDPSession }[]> {
  const context = page.context();
  const inside = page.frames().filter((frame) => frame !== page.mainFrame());
  const lines = await Promise.all([
    context.newCDPSession(page),
    // This fails for the ones that are not kept apart.
    ...inside.map((frame) => context.newCDPSession(frame).catch(() => undefined)),
  ]);
  return [page.mainFrame(), ...inside].flatMap((frame, at) => {
    const line = lines[at];
    return line ? [{ frame, line }] : [];
  });
}

/** Code, long texts in fields, and files with only text. The page as text has all of it on one line. */
async function linesIn(page: Page): Promise<Lines[]> {
  return page
    .locator('pre, textarea, input')
    .evaluateAll((all) =>
      all.flatMap((one): Lines[] => {
        if (!one.checkVisibility()) return [];
        const isField = one instanceof HTMLTextAreaElement || one instanceof HTMLInputElement;
        if (one instanceof HTMLInputElement && !/^(?:text|search|url|tel|email)$/.test(one.type))
          return [];
        // Many have a button to copy it right beside the code.
        const [code, ...others] = one.querySelectorAll('code');
        const box = code && others.length === 0 ? code : (one as HTMLElement);
        // biome-ignore lint/performance/useDomNodeTextContent: What shows, line by line.
        const text = isField ? one.value : box.innerText;
        const isOdd = /\n|\s{2}/.test(text.trim()) || (isField && /^ | $/.test(text));
        return isOdd ? [{ text, isField }] : [];
      }),
    )
    .catch(() => []);
}

/**
 * What is in the boxes to write in that a page made itself. Playwright only tells what is in the lines and links
 * inside of one, and leaves out the words that are right in it.
 */
async function writtenIn(page: Page, outline: string): Promise<Lines[]> {
  const areThere = await Promise.all(
    framesOf(page).map((frame) => frame.evaluate(hasWritten).catch(() => false)),
  );
  if (!areThere.includes(true)) return [];
  const refs = [...outline.matchAll(/^\s*- '?textbox\b.*? \[ref=(\w+)\]/gm)].map(
    ([, ref = '']) => ref,
  );
  const all = await Promise.all(
    refs.map(async (ref) => {
      const one = page.locator(`aria-ref=${ref}`);
      const text = await one.evaluate(wordsWritten, null, { timeout: USUAL_READ_MS });
      return { text, isField: true, ref };
    }),
  );
  return all.filter(({ text }) => text);
}

/** Runs inside the page. */
const hasWritten = () =>
  [...document.querySelectorAll<HTMLElement>('[contenteditable]')].some(
    (one) =>
      one.isContentEditable &&
      [...one.childNodes].some((part) => part instanceof Text && part.data.trim()),
  );
const wordsWritten = (one: Element): string => {
  const isIn = [...one.childNodes].some((part) => part instanceof Text && part.data.trim());
  // biome-ignore lint/performance/useDomNodeTextContent: What shows, line by line.
  return isIn && one instanceof HTMLElement && one.isContentEditable ? one.innerText : '';
};

/** Which column a table is sorted by. The page as text leaves that out. */
async function headsIn(page: Page): Promise<Extra[]> {
  return page
    .evaluate((): Extra[] =>
      [...document.querySelectorAll('th, [role=columnheader]')]
        .filter((head) => head.checkVisibility())
        .map((head) => {
          // Wikipedia and many others only tell it with a class.
          const said = head.getAttribute('aria-sort') ?? head.className;
          const isUp = /^ascending$|\bheaderSortUp\b/.test(said);
          const isDown = /^descending$|\bheaderSortDown\b/.test(said);
          const mark = isUp ? 'ascending' : isDown ? 'descending' : undefined;
          return { name: head.textContent ?? '', mark };
        }),
    )
    .catch(() => []);
}

/** Until it has loaded after all. There is nothing to see in it before that. */
async function hideStuck(frame: Frame): Promise<void> {
  const hide = (element: SVGElement | HTMLElement) => {
    const { visibility } = element.style;
    if (visibility === 'hidden') return;
    element.style.visibility = 'hidden';
    const show = () => {
      element.style.visibility = visibility;
    };
    element.addEventListener('load', show, { once: true });
  };
  const element = await frame.frameElement().catch(() => undefined);
  await element?.evaluate(hide).catch(() => {});
}

/** Chromium starts those by itself, and only what a page asks for says which browser it is from. */
const isForWorker = (request: Request) =>
  request.resourceType() === 'script' && !request.headers()['user-agent'];

/** Knows if a page is still loading something that could change what it says. */
export class Loading {
  readonly #page: Page;
  readonly #requests = new Set<Request>();
  /** When the last answer came. The page still has to show it. */
  #answered = 0;
  #watcher: JSHandle<Watcher> | undefined;
  /** The agent is busy in a page inside this page, so what that one loads counts too. */
  #isInside = false;
  /**
   * The next page, until its site answers. Chromium says nothing at all about a page that is
   * waiting for that: whoever asks waits too.
   */
  #next: Request | undefined;
  #left = () => {};
  /** Made before there is any trouble: a page that is stuck does not take a new one. */
  readonly #line: Promise<CDPSession | undefined>;
  readonly #texts: LateTexts;
  readonly #patienceMs: number;
  readonly #say: (news: string) => void;
  /** Since the last "watch" it asked for data or another page, or got a file to read. */
  asked = false;
  /** How many times someone was about to do something here. */
  turn = 0;
  /** The last things here were done without waiting for what comes of them. */
  owes = false;
  /** What stays open to its site, so news can come in at any time. */
  readonly #lines = new Set<object>();
  /** It started to go to another page after it was quiet, like after "One moment". */
  movedOn = false;
  /** Nobody has done anything on this page yet. What it does now, it does each time that it opens. */
  isNew = false;

  constructor(
    page: Page,
    say: (news: string) => void = () => {},
    { giveUpMs = GIVE_UP_MS, patienceMs = PATIENCE_MS } = {},
  ) {
    this.#page = page;
    this.#say = say;
    this.#patienceMs = patienceMs;
    this.#line = page
      .context()
      .newCDPSession(page)
      .catch(() => undefined);
    this.#texts = new LateTexts(page, this.#line);
    let timer: NodeJS.Timeout | undefined;
    const leave = (next: Request | undefined) => {
      clearTimeout(timer);
      this.#next = next;
      if (!next) return;
      this.movedOn = true;
      this.#left();
      timer = setTimeout(() => this.#stop().then(() => say(GAVE_UP)), giveUpMs).unref();
    };
    const arrived = (request: Request) => {
      if (this.#next === request) leave(undefined);
    };
    page.on('request', (request) => {
      if (request.isNavigationRequest() && frameOf(request) === page.mainFrame()) leave(request);
      const type = request.resourceType();
      if (type === 'eventsource' && !isMeasure(request.url())) this.#lines.add(request);
      if (!COUNTS.includes(type) || !this.#isPart(request)) return;
      this.#requests.add(request);
      if (ASKS.includes(type)) this.asked = true;
      if (isForWorker(request)) this.#unlessShared(request);
    });
    page.on('response', (response) => {
      const request = response.request();
      if (this.#next === request) {
        this.isNew = request.method() === 'GET';
        this.#lines.clear();
      }
      arrived(request);
    });
    const answered = (request: Request) => {
      arrived(request);
      this.#lines.delete(request);
      if (this.#requests.delete(request)) this.#answered = Date.now();
    };
    page.on('websocket', (line) => {
      if (isMeasure(line.url())) return;
      this.#lines.add(line);
      line.on('close', () => this.#lines.delete(line));
    });
    page.on('requestfinished', answered);
    page.on('requestfailed', answered);
    page.on('domcontentloaded', () => {
      this.#watcher = undefined;
    });
    page.on('close', () => clearTimeout(timer));
  }

  /**
   * What is not here now will not come by itself any more. That is only sure on a page where nobody has done
   * anything yet, with no line open to its site, and where nothing at all has changed for this long.
   */
  async isDone(ms: number): Promise<boolean> {
    if (this.isAway || !this.isNew || this.#lines.size > 0) return false;
    if ((await this.idleFor()) < ms) return false;
    const still = await this.#watcher?.evaluate((watcher) => watcher.stillFor()).catch(() => 0);
    if ((still ?? 0) < ms) return false;
    const { origin } = new URL(this.#page.url());
    return !(await this.#shared()).some((address) => new URL(address).origin === origin);
  }

  /**
   * Scripts that all tabs of a site have together. They run beside the pages, so no page hears when one has
   * loaded, and what they bring can come at any time.
   */
  async #shared(): Promise<string[]> {
    const all = await (await this.#line)?.send('Target.getTargets').catch(() => undefined);
    return (all?.targetInfos ?? []).flatMap(({ type, url }) =>
      type === 'shared_worker' && URL.canParse(url) ? url : [],
    );
  }

  async #unlessShared(request: Request): Promise<void> {
    if ((await this.#shared()).includes(request.url())) this.#requests.delete(request);
  }

  /** What was done last changed nothing at all, also not how anything looks, and it asked the site for nothing. */
  async isUntouched(): Promise<boolean> {
    if (this.isAway || this.asked || this.#page.frames().length > 1) return false;
    const answer = this.#watcher?.evaluate((watcher) => watcher.isUntouched()).catch(() => false);
    return (await answer) ?? false;
  }

  /**
   * What the browser says about a field, when it did not send a form because of that one. Only people see
   * that: it is in a small box beside the field, and that is not a part of the page.
   */
  async refusal(): Promise<string | undefined> {
    if (this.isAway || this.asked) return undefined;
    const answer = this.#watcher
      ?.evaluate((watcher) => ({ says: watcher.refusal() }))
      .catch(() => undefined);
    // A page that leaves, or has no time, has not refused anything.
    const said = await this.#unless(answer, LEAVE_MS);
    return typeof said === 'object' ? said.says : undefined;
  }

  /** Its next page is on the way, and the site has not answered yet. */
  get isAway(): boolean {
    return this.#next !== undefined;
  }

  /** Waits for the site to answer. Says if it did. */
  async answer(ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; this.isAway && !this.#page.isClosed(); await sleep(10)) {
      if (Date.now() >= end) return false;
    }
    return true;
  }

  /** Fails when the site has not answered by then. */
  async arrive(ms = this.#patienceMs): Promise<void> {
    if (await this.answer(ms)) return;
    throw new MatchaError(
      'SITE_CHANGED',
      'The site has not answered yet. Look again to wait longer, or go somewhere else.',
    );
  }

  /**
   * Makes sure that the page can answer. Nothing gets through to one that is busy in its own code,
   * so when that never ends, the code is stopped.
   */
  async wake(): Promise<void> {
    if (await this.#free(this.#patienceMs)) this.#say(FREED);
  }

  /** Call this before going somewhere else. What the page is doing does not have to end first. */
  async leave(): Promise<void> {
    await this.#stop();
    await this.#free(LEAVE_MS);
  }

  /** Like the stop button of a browser. The page from before stays. */
  async #stop(): Promise<void> {
    if (this.isAway) await this.#tell('Page.stopLoading');
  }

  /** Says if it had to stop something. */
  async #free(ms: number): Promise<boolean> {
    if (await this.#answers(ms)) return false;
    await this.#tell('Runtime.terminateExecution');
    // Some begin again right away.
    await sleep(BUSY_MS);
    if (await this.#answers(LEAVE_MS)) return true;
    throw new MatchaError(
      'SITE_CHANGED',
      'This page is stuck in its own code, and that can not be stopped. Close this tab, and open the address in a new one.',
    );
  }

  /** One that leaves is not busy. Its site is the one to wait for then. */
  async #answers(ms: number): Promise<boolean> {
    if (this.isAway) return true;
    const answer = this.#page.evaluate(() => true).catch(() => true);
    return (await this.#unless(answer, ms)) !== 'late';
  }

  /** Waits for something from the page, unless that takes too long or the page leaves. */
  #unless<T>(wanted: Promise<T> | undefined, ms: number): Promise<T | 'away' | 'late' | undefined> {
    const away = new Promise<'away'>((resolve) => {
      this.#left = () => resolve('away');
    });
    return Promise.race([wanted, away, sleep(ms, 'late' as const, { ref: false })]);
  }

  async #tell(what: 'Page.stopLoading' | 'Runtime.terminateExecution'): Promise<void> {
    await (await this.#line)?.send(what).catch(() => {});
  }

  /**
   * Call this before doing something, and "settle" after it. What started before now does not
   * count any more, like a request that never ends.
   */
  async watch(frame: Frame = this.#page.mainFrame()): Promise<void> {
    this.turn++;
    // What nobody waited for is still to come, and whoever waits next wants that too.
    if (!this.owes) {
      this.#requests.clear();
      this.#answered = 0;
      this.asked = false;
    }
    this.movedOn = false;
    this.isNew = false;
    this.#isInside = frame !== this.#page.mainFrame();
    await this.#texts.listen();
    // After a click or two on a tab behind another, Chromium draws it once a second from then on.
    await toFront(this.#page);
    await this.#watchIn(frame);
  }

  /** Call this when the page got a file. It only starts on that now, however long ago "watch" was. */
  async gotFile(): Promise<void> {
    this.asked = true;
    const begun = this.#watcher?.evaluate((watcher) => watcher.begin()).catch(() => {});
    await this.#unless(begun, LEAVE_MS);
  }

  /**
   * Waits until nothing is loading and the page has stopped changing, but not for ever: some
   * pages never do. Says if it did go quiet.
   */
  async settle(ms: number, how: Settling = {}): Promise<boolean> {
    this.owes = false;
    for (let isFirst = true; ; isFirst = false) {
      const isQuiet = await this.#settle(ms, how);
      this.movedOn = false;
      if (isQuiet || this.isAway) return isQuiet;
      const from = Date.now();
      await this.wake();
      // How long a page was too busy to answer says nothing about how long it needs after that.
      if (!isFirst || Date.now() - from < BUSY_MS) return false;
    }
  }

  async #settle(
    ms: number,
    { quiet = QUIET_MS, isPatient = false, fromNow = false }: Settling,
  ): Promise<boolean> {
    let deadline = Date.now() + ms;
    let patience = this.#patienceMs;
    const left = () => Math.max(1, deadline - Date.now());
    // Nothing was done on a page that is new, so there is no reaction to wait for.
    let start = START_MS;
    while ((Date.now() < deadline || this.isAway) && !this.#page.isClosed()) {
      if (this.isAway) {
        // How long a site takes to answer says nothing about how long its page needs.
        const from = Date.now();
        if (!(await this.answer(patience))) return false;
        patience -= Date.now() - from;
        deadline += Date.now() - from;
        continue;
      }
      if (!this.#watcher) {
        start = 0;
        await this.#page.waitForLoadState('domcontentloaded', { timeout: left() }).catch(() => {});
        await this.#unless(this.#watchIn(this.#page.mainFrame()), left());
      }
      const drawing = this.#answered + quiet - Date.now();
      if (this.#requests.size > 0 || drawing > 0) {
        await sleep(Math.min(Math.max(drawing, 10), left()));
        continue;
      }
      const isQuiet = this.#watcher
        ?.evaluate((watcher, wanted) => watcher.quiet(wanted), {
          ...{ quiet, start, isPatient, fromNow },
        })
        .then(() => 'quiet')
        .catch(() => 'gone');
      const state = await this.#unless(isQuiet, left());
      if (state === 'late') break;
      if (state === 'gone') {
        // It is moving to another page, and that one starts from nothing.
        this.#watcher = undefined;
        this.#isInside = false;
        await sleep(10);
      } else if (
        state === 'quiet' &&
        this.#requests.size === 0 &&
        Date.now() - this.#answered >= quiet
      )
        return true;
    }
    return this.#page.isClosed();
  }

  /** For how long nothing came, went or loaded, as far as anyone looked. */
  async idleFor(): Promise<number> {
    if (this.#requests.size > 0) return 0;
    if (!this.#watcher) await this.#watchIn(this.#page.mainFrame());
    const idle = await this.#watcher?.evaluate((watcher) => watcher.idleFor()).catch(() => 0);
    return Math.min(idle ?? 0, Date.now() - this.#answered);
  }

  async #watchIn(frame: Frame): Promise<void> {
    const old = this.#watcher;
    this.#watcher = await frame.evaluateHandle(watchPage).catch(() => undefined);
    await old?.evaluate((watcher) => watcher.stop()).catch(() => {});
    await old?.dispose().catch(() => {});
  }

  /** Not what counts visitors, and not what another site's box on this page does for itself. */
  #isPart(request: Request): boolean {
    if (isMeasure(request.url())) return false;
    if (this.#isInside || request.isNavigationRequest()) return true;
    try {
      const frame = request.frame();
      const main = this.#page.mainFrame();
      return frame === main || sameSite(new URL(frame.url()).host, new URL(main.url()).host);
    } catch {
      return true;
    }
  }
}

interface Watcher {
  /** What the page reacts to begins now. */
  begin(): void;
  quiet(wanted: Required<Settling> & { start: number }): Promise<void>;
  idleFor(): number;
  stillFor(): number;
  /** Since what was done last. Nobody can tell for what a page draws by itself. */
  isUntouched(): boolean;
  refusal(): string | undefined;
  stop(): void;
}

/** Runs inside the page. Sees elements come and go, also in shadow roots. */
function watchPage(): Watcher {
  /** Timers are never quite on time. */
  const LATE_MS = 25;
  const ACTIONS = ['pointerdown', 'keydown'];
  const ENDS = ['pointerup', 'keyup'];
  const FADED = ['transitionend', 'animationend'];
  /** When the action began that the page may react to. */
  let started = performance.now();
  /** When the last element came or went. Text alone can go on for ever, like a clock. */
  let last = started;
  /** When anything changed at all, also text, or how far a bar is. */
  let changed = started;
  let isChanged = false;
  const roots = new WeakSet<Node>();
  const observer = new MutationObserver((changes) => {
    isChanged = true;
    changed = performance.now();
    for (const { addedNodes, removedNodes } of changes) {
      for (const node of [...addedNodes, ...removedNodes]) {
        if (node instanceof Element) last = performance.now();
      }
      for (const node of addedNodes) if (node instanceof Element) lookInside(node);
    }
  });
  const watch = (root: Document | ShadowRoot) => {
    if (roots.has(root)) return;
    roots.add(root);
    const all = { childList: true, subtree: true, characterData: true, attributes: true };
    observer.observe(root, all);
    lookInside(root);
  };
  const lookInside = (parent: ParentNode) => {
    if (parent instanceof Element && parent.shadowRoot) watch(parent.shadowRoot);
    for (const element of parent.querySelectorAll('*')) {
      if (element.shadowRoot) watch(element.shadowRoot);
    }
  };
  watch(document);
  /** Finding a thing, and waiting until it can be used, can take longer than any reaction. */
  const begin = () => {
    started = performance.now();
    last = started;
    isChanged = false;
  };
  /** Many pages only react to this. On a slow machine it comes a good while after the beginning. */
  const end = () => {
    started = performance.now();
  };
  for (const kind of ACTIONS) addEventListener(kind, begin, { capture: true, passive: true });
  for (const kind of ENDS) addEventListener(kind, end, { capture: true, passive: true });
  /** Boxes fade or slide away first, and are only really gone at the end. */
  const isLeaving = ({ playState, effect }: Animation) => {
    if (playState !== 'running' || !(effect instanceof KeyframeEffect)) return false;
    const { target } = effect;
    if (!target?.textContent?.trim()) return false;
    if (Number(effect.getComputedTiming().endTime) > 1000) return false;
    const end: Record<string, unknown> = effect.getKeyframes().at(-1) ?? {};
    const isNothing = (size: unknown) => Number.parseFloat(String(size)) === 0;
    return (
      Number(end.opacity ?? 1) < 0.2 ||
      end.visibility === 'hidden' ||
      isNothing(end.height) ||
      isNothing(end.maxHeight) ||
      ('transform' in end && getComputedStyle(target).position === 'fixed')
    );
  };
  /** Whoever looks too late to see it leave still knows that it did, a moment ago. */
  const left = ({ target }: Event) => {
    if (!(target instanceof Element) || !target.textContent?.trim()) return;
    const { opacity, visibility, height } = getComputedStyle(target);
    const isUnseen = Number(opacity) < 0.2 || visibility === 'hidden' || height === '0px';
    if (isUnseen) last = performance.now();
  };
  for (const kind of FADED) addEventListener(kind, left, { capture: true, passive: true });
  /** The first field that is not right when a form should go out. The browser leads people to that one. */
  let wrong: Element | undefined;
  /** What a page asks after that is about the next one. */
  let isSent = false;
  const refuse = ({ target }: Event) => {
    if (target instanceof Element && !isSent) wrong ??= target;
  };
  const sent = () => {
    isSent = true;
  };
  addEventListener('invalid', refuse, { capture: true, passive: true });
  addEventListener('submit', sent, { capture: true, passive: true });
  return {
    begin,
    quiet: ({ quiet, start, isPatient, fromNow }) =>
      new Promise((resolve) => {
        if (fromNow) last = performance.now();
        let due = performance.now();
        const checkIn = (ms: number) => {
          due = performance.now() + ms;
          setTimeout(check, ms);
        };
        const check = () => {
          const now = performance.now();
          // Late means that the page or the machine was busy. That time does not count as quiet, so
          // a slow one gets more of it.
          if (now - due > LATE_MS) last = Math.min(now, last + now - due);
          // What fades away is taken out just after that.
          if (start > 0 && document.getAnimations().some(isLeaving)) last = now;
          const first = isChanged && !isPatient ? 0 : started + start - now;
          const left = Math.max(last + quiet - now, first);
          if (left <= 0 && document.readyState !== 'loading') resolve();
          else checkIn(Math.min(Math.max(left, 10), 25));
        };
        // What the page still had to do goes first.
        checkIn(0);
      }),
    idleFor: () => performance.now() - last,
    stillFor: () => performance.now() - changed,
    isUntouched: () => !isChanged && !document.querySelector('canvas, video'),
    refusal: () => {
      const field = wrong as HTMLInputElement | undefined;
      // Some pages only ask if a form is right, to show that in their own way. Then nobody is led there.
      if (!field?.isConnected || field.ownerDocument.activeElement !== field) return undefined;
      if (field.validity.valid) return undefined;
      // It can say what is in the field, or how long that is.
      return field.type === 'password' ? 'It is not right yet.' : field.validationMessage;
    },
    stop: () => {
      observer.disconnect();
      for (const kind of ACTIONS) removeEventListener(kind, begin, { capture: true });
      for (const kind of ENDS) removeEventListener(kind, end, { capture: true });
      for (const kind of FADED) removeEventListener(kind, left, { capture: true });
      removeEventListener('invalid', refuse, { capture: true });
      removeEventListener('submit', sent, { capture: true });
    },
  };
}
