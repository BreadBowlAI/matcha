import type { BrowserContext, Page } from 'playwright-core';
import { openBlank, shut } from './session.ts';

const LOAD_MS = 20_000;
/** Each one is a program that takes memory, so not many, and not for long. */
const [MOST, KEEP_MS] = [4, 60_000];

interface Kept {
  origin: string;
  page: Page;
  timer: NodeJS.Timeout;
}

/**
 * Empty pages of our own on the sites that are asked for data. Making one takes about as long as an
 * answer, so the last ones wait a while for the next question.
 */
export class BlankPages {
  readonly #context: BrowserContext;
  /** The oldest first. */
  readonly #free: Kept[] = [];

  constructor(context: BrowserContext) {
    this.#context = context;
  }

  /** One page for one question at a time. After a problem it is not used again. */
  async on<T>(address: string, work: (page: Page) => Promise<T>): Promise<T> {
    const { origin } = new URL(address);
    const page = this.#take(origin) ?? (await this.#make(address));
    const blank = page.url();
    let isGood = false;
    try {
      const done = await work(page);
      isGood = page.url() === blank;
      return done;
    } finally {
      if (isGood) this.#keep(origin, page);
      else shut(page);
    }
  }

  async #make(address: string): Promise<Page> {
    const page = await this.#context.newPage();
    try {
      await openBlank(page, address, LOAD_MS);
      return page;
    } catch (error) {
      shut(page);
      throw error;
    }
  }

  #take(origin: string): Page | undefined {
    const at = this.#free.findLastIndex((kept) => kept.origin === origin && !kept.page.isClosed());
    const [kept] = at < 0 ? [] : this.#free.splice(at, 1);
    clearTimeout(kept?.timer);
    return kept?.page;
  }

  #keep(origin: string, page: Page): void {
    const kept = { origin, page, timer: setTimeout(() => this.#drop(kept), KEEP_MS) };
    kept.timer.unref();
    this.#free.push(kept);
    const [oldest] = this.#free;
    if (this.#free.length > MOST && oldest) this.#drop(oldest);
  }

  #drop(kept: Kept): void {
    const at = this.#free.indexOf(kept);
    if (at < 0) return;
    this.#free.splice(at, 1);
    clearTimeout(kept.timer);
    shut(kept.page);
  }
}
