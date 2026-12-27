import type { BrowserContext, Page } from 'playwright-core';
import { openBlank, shut } from './session.ts';

const LOAD_MS = 20_000;
/** Each one is a program that takes memory, so not many, and not for long. */
const [MOST, KEEP_MS] = [4, 60_000];

interface Kept {
  page: Page;
  timer: NodeJS.Timeout;
}

/**
 * Empty pages of our own on the sites that are asked for data. Making one takes about as long as an
 * answer, so the last ones wait a while for the next question.
 */
export class BlankPages {
  readonly #context: BrowserContext;
  readonly #free = new Map<string, Kept>();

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
      if (isGood && !this.#free.has(origin)) this.#keep(origin, page);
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
    const kept = this.#free.get(origin);
    if (!kept) return undefined;
    clearTimeout(kept.timer);
    this.#free.delete(origin);
    return kept.page.isClosed() ? undefined : kept.page;
  }

  #keep(origin: string, page: Page): void {
    const timer = setTimeout(() => this.#drop(origin), KEEP_MS);
    timer.unref();
    this.#free.set(origin, { page, timer });
    const [oldest] = this.#free.keys();
    if (this.#free.size > MOST && oldest) this.#drop(oldest);
  }

  #drop(origin: string): void {
    const page = this.#take(origin);
    if (page) shut(page);
  }
}
