import { setTimeout as sleep } from 'node:timers/promises';
import { type Head, withOrder } from '@matcha/core';
import { sameSite } from '@matcha/protocol';
import type { Frame, JSHandle, Page, Request } from 'playwright-core';

const ASKS = ['document', 'xhr', 'fetch'];
const COUNTS = [...ASKS, 'script'];

/** They count visitors, errors and ads. What a page says never waits for them. */
const MEASURES =
  /(^|\.)(google-analytics|googletagmanager|googlesyndication|googleadservices|doubleclick|adsrvr|criteo|taboola|outbrain|scorecardresearch|quantserve|chartbeat|cloudflareinsights|connect\.facebook|bat\.bing|clarity|hotjar|segment|sentry|sentry-cdn|backtrace|bugsnag|browser-intake-datadoghq|nr-data|newrelic|amplitude|mixpanel|fullstory|hs-analytics|plausible|[mr]\.stripe)\.(com|net|io|org|ms|network)$/;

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

const READ_MS = 20_000;
/** Reading takes less than this, unless a page inside the page does not answer. */
const USUAL_READ_MS = 4_000;
const ANSWER_MS = 500;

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
  const outline = await snapshotOf(page);
  return outline.includes('columnheader') ? withOrder(outline, await headsIn(page)) : outline;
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

/** Which column a table is sorted by. The page as text leaves that out. */
async function headsIn(page: Page): Promise<Head[]> {
  return page
    .evaluate((): Head[] =>
      [...document.querySelectorAll('th, [role=columnheader]')]
        .filter((head) => head.checkVisibility())
        .map((head) => {
          // Wikipedia and many others only tell it with a class.
          const said = head.getAttribute('aria-sort') ?? head.className;
          const isUp = /^ascending$|\bheaderSortUp\b/.test(said);
          const isDown = /^descending$|\bheaderSortDown\b/.test(said);
          const order = isUp ? 'ascending' : isDown ? 'descending' : undefined;
          return { name: head.textContent ?? '', order };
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

/** Knows if a page is still loading something that could change what it says. */
export class Loading {
  readonly #page: Page;
  readonly #requests = new Set<Request>();
  /** When the last answer came. The page still has to show it. */
  #answered = 0;
  #watcher: JSHandle<Watcher> | undefined;
  /** The agent is busy in a page inside this page, so what that one loads counts too. */
  #isInside = false;
  /** It asked for data or another page since the last "watch". */
  asked = false;

  constructor(page: Page) {
    this.#page = page;
    page.on('request', (request) => {
      const type = request.resourceType();
      if (!COUNTS.includes(type) || !this.#isPart(request)) return;
      this.#requests.add(request);
      if (ASKS.includes(type)) this.asked = true;
    });
    const answered = (request: Request) => {
      if (this.#requests.delete(request)) this.#answered = Date.now();
    };
    page.on('requestfinished', answered);
    page.on('requestfailed', answered);
    page.on('domcontentloaded', () => {
      this.#watcher = undefined;
    });
  }

  /**
   * Call this before doing something, and "settle" after it. What started before now does not
   * count any more, like a request that never ends.
   */
  async watch(frame: Frame = this.#page.mainFrame()): Promise<void> {
    this.#requests.clear();
    this.#answered = 0;
    this.asked = false;
    this.#isInside = frame !== this.#page.mainFrame();
    // After a click or two on a tab behind another, Chromium draws it once a second from then on.
    await this.#page.bringToFront().catch(() => {});
    await this.#watchIn(frame);
  }

  /**
   * Waits until nothing is loading and the page has stopped changing, but not for ever: some
   * pages never do. Says if it did go quiet.
   */
  async settle(
    ms: number,
    { quiet = QUIET_MS, isPatient = false, fromNow = false }: Settling = {},
  ): Promise<boolean> {
    const deadline = Date.now() + ms;
    const left = () => Math.max(1, deadline - Date.now());
    // Nothing was done on a page that is new, so there is no reaction to wait for.
    let start = START_MS;
    while (Date.now() < deadline && !this.#page.isClosed()) {
      if (!this.#watcher) {
        start = 0;
        await this.#page.waitForLoadState('domcontentloaded', { timeout: left() }).catch(() => {});
        await this.#watchIn(this.#page.mainFrame());
      }
      const drawing = this.#answered + quiet - Date.now();
      if (this.#requests.size > 0 || drawing > 0) {
        await sleep(Math.min(Math.max(drawing, 10), left()));
        continue;
      }
      const state = await Promise.race([
        this.#watcher
          ?.evaluate((watcher, wanted) => watcher.quiet(wanted), {
            ...{ quiet, start, isPatient, fromNow },
          })
          .then(() => 'quiet')
          .catch(() => 'gone'),
        sleep(left(), 'late'),
      ]);
      if (state === 'late') break;
      if (state !== 'quiet') {
        // It is moving to another page, and that one starts from nothing.
        this.#watcher = undefined;
        this.#isInside = false;
        await sleep(10);
      } else if (this.#requests.size === 0 && Date.now() - this.#answered >= quiet) return true;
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
    const { hostname } = new URL(request.url());
    if (MEASURES.test(hostname)) return false;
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
  quiet(wanted: Required<Settling> & { start: number }): Promise<void>;
  idleFor(): number;
  stop(): void;
}

/** Runs inside the page. Sees elements come and go, also in shadow roots. */
function watchPage(): Watcher {
  const started = performance.now();
  /** When the last element came or went. Text alone can go on for ever, like a clock. */
  let last = started;
  let isChanged = false;
  const roots = new WeakSet<Node>();
  const observer = new MutationObserver((changes) => {
    isChanged = true;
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
  return {
    quiet: ({ quiet, start, isPatient, fromNow }) =>
      new Promise((resolve) => {
        if (fromNow) last = performance.now();
        const check = () => {
          const now = performance.now();
          const first = isChanged && !isPatient ? 0 : started + start - now;
          const left = Math.max(last + quiet - now, first);
          const isWaiting =
            document.readyState === 'loading' ||
            (start > 0 && document.getAnimations().some(isLeaving));
          if (left <= 0 && !isWaiting) resolve();
          else setTimeout(check, Math.min(Math.max(left, 10), 25));
        };
        check();
      }),
    idleFor: () => performance.now() - last,
    stop: () => observer.disconnect(),
  };
}
