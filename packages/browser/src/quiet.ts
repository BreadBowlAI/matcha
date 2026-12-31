import type { BrowserContext, CDPSession, Page } from 'playwright-core';
import type { Unseen } from './unseen.ts';

/** Chromium takes a picture of the whole tab for this, so ask for as little as it can give. */
const TINY = {
  format: 'jpeg',
  quality: 1,
  maxWidth: 16,
  maxHeight: 16,
  everyNthFrame: 1000,
} as const;

/** A row of a table each, and what someone looks at next to them. */
const MOST_DRAWN = 6;
/** Pictures of a page where something always moves cost a lot, so not for ever. */
const DRAWN_MS = 30_000;

/**
 * Chromium draws a tab behind another once a second, unless someone takes pictures of it. Then whatever fades
 * away there lies over the buttons for long. So this takes pictures of all tabs that were used last, and not
 * only of one: rows of a table are done in several tabs at the same time.
 */
class Cameras {
  /** One for each tab. Chromium takes away its passkeys when this line ends, so it stays. */
  readonly #all = new WeakMap<Page, Promise<CDPSession>>();
  /** When each of them stops. The one that was used last comes last. */
  readonly #drawn = new Map<Page, NodeJS.Timeout>();

  async on(page: Page): Promise<void> {
    const before = this.#drawn.get(page);
    clearTimeout(before);
    this.#drawn.delete(page);
    this.#drawn.set(page, setTimeout(() => this.#off(page), DRAWN_MS).unref());
    if (before) return;
    const [oldest] = this.#drawn.keys();
    if (oldest && this.#drawn.size > MOST_DRAWN) this.#off(oldest);
    let camera = this.#all.get(page);
    if (!camera) {
      page.once('close', () => this.#off(page));
      camera = cameraOn(page);
      this.#all.set(page, camera);
    }
    await (await camera).send('Page.startScreencast', TINY);
  }

  #off(page: Page): void {
    clearTimeout(this.#drawn.get(page));
    this.#drawn.delete(page);
    void this.#all
      .get(page)
      ?.then((camera) => camera.send('Page.stopScreencast'))
      .catch(() => {});
  }
}

/**
 * A browser whose window nobody may see. When a tab comes to the front on a Mac, its program does too, in the
 * middle of what someone is doing there. So here, none ever does.
 */
class Quiet {
  readonly #context: BrowserContext;
  readonly place: Unseen;
  /** To the browser itself, and not to one of its tabs. */
  #line: Promise<CDPSession> | undefined;
  #opening: Promise<unknown> = Promise.resolve();

  constructor(context: BrowserContext, place: Unseen) {
    this.#context = context;
    this.place = place;
  }

  /** One at a time, or nobody could tell whose tab it is that comes. */
  open(): Promise<Page> {
    const opened = this.#opening.then(async () => {
      this.#line ??= this.#context.browser()?.newBrowserCDPSession();
      const line = await this.#line;
      if (!line) return this.#context.newPage();
      const [page] = await Promise.all([
        // One that a page opens itself can come at the same time.
        this.#context.waitForEvent('page', { predicate: async (one) => !(await one.opener()) }),
        line.send('Target.createTarget', { url: 'about:blank', background: true }),
      ]);
      return page;
    });
    this.#opening = opened.catch(() => {});
    return opened;
  }
}

async function cameraOn(page: Page): Promise<CDPSession> {
  const camera = await page.context().newCDPSession(page);
  camera.on('Page.screencastFrame', ({ sessionId }) => {
    camera.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  return camera;
}

const quiet = new WeakMap<BrowserContext, Quiet>();
const cameras = new WeakMap<BrowserContext, Cameras>();

/** From now on, nothing in here comes to the front of someone's screen, unless it has to. */
export const keepQuiet = (context: BrowserContext, place: Unseen): void => {
  quiet.set(context, new Quiet(context, place));
};

export const newPage = (context: BrowserContext): Promise<Page> =>
  quiet.get(context)?.open() ?? context.newPage();

/** Chromium draws this one as fast as it can from now on, also when others are used next to it. */
export const toFront = async (page: Page): Promise<void> => {
  const context = page.context();
  const mine = cameras.get(context) ?? new Cameras();
  cameras.set(context, mine);
  const isDrawn = mine.on(page);
  const isBefore = quiet.has(context) ? undefined : page.bringToFront();
  await Promise.all([isDrawn, isBefore].map((one) => one?.catch(() => {})));
};

/**
 * Puts a tab before the others for real, for what Chromium does in no other one. A person on a Mac sees it
 * until someone calls what comes back, so call it soon.
 */
export const inFront = async (page: Page): Promise<() => void> => {
  const bring = () => page.bringToFront();
  const away = await quiet.get(page.context())?.place.show(bring);
  if (away) return away;
  await bring();
  return () => {};
};
