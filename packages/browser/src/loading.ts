import { setTimeout as sleep } from 'node:timers/promises';
import type { Page, Request } from 'playwright-core';

const COUNTS = ['document', 'xhr', 'fetch', 'script'];

/** Knows if a page is still loading something that could change what it says. */
export class Loading {
  readonly #page: Page;
  readonly #requests = new Set<Request>();

  constructor(page: Page) {
    this.#page = page;
    page.on('request', (request) => {
      if (COUNTS.includes(request.resourceType())) this.#requests.add(request);
    });
    page.on('requestfinished', (request) => this.#requests.delete(request));
    page.on('requestfailed', (request) => this.#requests.delete(request));
  }

  /** Stops waiting for what started before now, like a request that never ends. */
  forget(): void {
    this.#requests.clear();
  }

  /** Waits for the page to go quiet, but not for ever: some pages never do. */
  async settle(ms: number): Promise<void> {
    const deadline = Date.now() + ms;
    let quiet = 0;
    while (quiet < 2 && Date.now() < deadline && !this.#page.isClosed()) {
      await sleep(75);
      quiet = this.#requests.size === 0 ? quiet + 1 : 0;
    }
    const timeout = Math.max(1, deadline - Date.now());
    await this.#page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
  }
}
