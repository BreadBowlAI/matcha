import type { Page as Pieces, Step } from '@matcha/blanks';

/** A page as the agent first found it, and how far along the trail that was. */
interface Start {
  address: string;
  at: number;
  page: Promise<Pieces | undefined>;
}

const MOST_STEPS = 12;
const MOST_STARTS = 3;

/**
 * What was done in a tab, and what its pages said before. Together they show how a blank gets
 * another value. It stays in memory: typed words are never written down from here.
 */
export class Trail {
  #steps: (Step | undefined)[] = [];
  #starts: Start[] = [];

  /**
   * Pages often fill in late. So until something is done on a page, the newest look at it counts,
   * and `take` is only called for that.
   */
  async arrive(address: string, take: () => Promise<Pieces>): Promise<void> {
    const at = this.#steps.length;
    const known = this.#starts.find((start) => start.address === address);
    if (known && known.at !== at) return;
    const page = take().catch(() => known?.page);
    const others = this.#starts.filter((start) => start !== known);
    this.#starts = [...others, { address, at, page }].slice(-MOST_STARTS);
    await page;
  }

  /** Something private was done, like signing in. Nothing of it stays. */
  end(): void {
    this.#steps = [];
    this.#starts = [];
  }

  /** An unclear step only spoils what comes right after it. The next one can be learned alone. */
  next(): void {
    if (this.#steps.length > 0 && this.#steps.at(-1) === undefined) this.end();
  }

  /** Without a step, something was done that nobody could do again from these notes. */
  add(step: Step | undefined): void {
    this.#steps.push(step);
    this.#starts = this.#starts.filter(({ at }) => this.#steps.length - at <= MOST_STEPS);
  }

  /**
   * What was done since this page was first seen. Nothing, if that was only looking around. And no
   * steps, if they can't all be done again.
   */
  async since(address: string): Promise<{ page: Pieces; steps?: Step[] } | undefined> {
    const start = this.#starts.find((one) => one.address === address);
    const done = this.#steps.slice(start?.at);
    if (!start || done.every((step) => step?.do === 'go')) return undefined;
    const page = await start.page;
    const steps = done.filter((step) => step !== undefined);
    return page && { page, ...(steps.length === done.length && { steps }) };
  }

  /** What happened up to now is known, so the next change starts here. */
  restart(address: string, page: Pieces): void {
    const start = { address, at: this.#steps.length, page: Promise.resolve(page) };
    this.#starts = [...this.#starts.filter((one) => one.address !== address), start];
  }
}
