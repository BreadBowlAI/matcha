import { setTimeout as sleep } from 'node:timers/promises';
import type { Page, Request } from 'playwright-core';

const COUNTS = ['document', 'xhr', 'fetch', 'script'];

/** Checks in a row. Fewer, and a pause between two parts of a big page looks like the end. */
const QUIET = 4;

/** The page as text, the way Chromium tells it to screen readers. */
export const outlineOf = (page: Page) => page.ariaSnapshot({ mode: 'ai', timeout: 20_000 });

/** Knows if a page is still loading something that could change what it says. */
export class Loading {
  readonly #page: Page;
  readonly #requests = new Set<Request>();
  /** It asked for data or another page since the last "forget". */
  asked = false;

  constructor(page: Page) {
    this.#page = page;
    page.on('request', (request) => {
      const type = request.resourceType();
      if (COUNTS.includes(type)) this.#requests.add(request);
      if (['document', 'xhr', 'fetch'].includes(type)) this.asked = true;
    });
    page.on('requestfinished', (request) => this.#requests.delete(request));
    page.on('requestfailed', (request) => this.#requests.delete(request));
  }

  /** Stops waiting for what started before now, like a request that never ends. */
  forget(): void {
    this.#requests.clear();
    this.asked = false;
  }

  /**
   * Waits until nothing is loading and the page has stopped growing, but not for ever: some
   * pages never do. A busy page answers late, so asking for its size also waits for its code.
   * Says if it did go quiet.
   */
  async settle(ms: number, checks = QUIET): Promise<boolean> {
    const deadline = Date.now() + ms;
    let quiet = 0;
    let before: number | undefined;
    while (quiet < checks && Date.now() < deadline && !this.#page.isClosed()) {
      await sleep(75);
      const size = await Promise.race([
        this.#size(),
        sleep(Math.max(1, deadline - Date.now()), undefined),
      ]);
      quiet = this.#requests.size === 0 && size !== undefined && size === before ? quiet + 1 : 0;
      before = size;
    }
    const timeout = Math.max(1, deadline - Date.now());
    await this.#page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
    return quiet === checks || this.#page.isClosed();
  }

  /** How many elements there are. Nothing while it is moving to another page. */
  #size(): Promise<number | undefined> {
    return this.#page
      .locator('*')
      .count()
      .catch(() => undefined);
  }
}
