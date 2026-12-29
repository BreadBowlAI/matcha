import type { BrowserContext, Page } from 'playwright-core';
import { newPage } from './quiet.ts';
import { openBlank, shut } from './session.ts';

const LOAD_MS = 20_000;
/** Each one is a program that takes memory, so not many, and not for long. */
const [MOST, KEEP_MS] = [6, 60_000];

interface Kept {
  /** Where it is, and which other host it can ask. */
  place: string;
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
  async on<T>(address: string, work: (page: Page) => Promise<T>, host?: string): Promise<T> {
    const place = `${new URL(address).origin} ${host ?? ''}`;
    const page = this.#take(place) ?? (await this.#make(address, host));
    const blank = page.url();
    let isGood = false;
    try {
      const done = await work(page);
      isGood = page.url() === blank;
      return done;
    } finally {
      if (isGood) this.#keep(place, page);
      else shut(page);
    }
  }

  async #make(address: string, host?: string): Promise<Page> {
    const page = await newPage(this.#context);
    try {
      await openBlank(page, address, LOAD_MS, host);
      return page;
    } catch (error) {
      shut(page);
      throw error;
    }
  }

  #take(place: string): Page | undefined {
    const at = this.#free.findLastIndex((kept) => kept.place === place && !kept.page.isClosed());
    const [kept] = at < 0 ? [] : this.#free.splice(at, 1);
    clearTimeout(kept?.timer);
    return kept?.page;
  }

  #keep(place: string, page: Page): void {
    const kept = { place, page, timer: setTimeout(() => this.#drop(kept), KEEP_MS) };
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
