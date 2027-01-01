import {
  type Along,
  along,
  groupFrom,
  isLent,
  isRest,
  type Leaf,
  type Lent,
  type Seen,
  type Spot,
  seenAt,
  sentFrom,
  withAlong,
} from '@matcha/manifest';
import { MatchaError, sameSite } from '@matcha/protocol';
import type { BrowserContext, Page, Request } from 'playwright-core';
import { unwrapped } from './session.ts';

/** A question of a shortcut, and where it goes. */
interface Question {
  method: string;
  url: URL;
}
/** What a page has lent, by the place where it goes, and who that page is. */
interface Loan {
  values: Map<string, string>;
  origin: string;
  at: number;
}

const typeOf = (request: Request) => request.headers()['content-type'] ?? '';

/** Some sites send you on from example.com to www.example.com, and it is the same there. */
const isSameHost = (one: URL, other: URL) =>
  one.protocol === other.protocol &&
  one.host.replace(/^www\./, '') === other.host.replace(/^www\./, '');

/**
 * What a page has sent in the same place of the same question. A header says who asks, so there it can
 * be any question to that host. Undefined when it is not there.
 */
export function lentBy(request: Request, { method, url }: Question, spot: Spot) {
  const asked = new URL(request.url());
  if (!isSameHost(asked, url)) return undefined;
  const isIt = asked.pathname === url.pathname && request.method() === method;
  if (spot[0] !== 'headers' && !isIt) return undefined;
  const text = spot[0] === 'body' ? request.postData() : undefined;
  const seen: Seen = {
    headers: spot[0] === 'headers' ? request.headers() : {},
    query: spot[0] === 'query' ? groupFrom(asked.search) : {},
    ...(text && { body: sentFrom(text, typeOf(request)) }),
  };
  return seenAt(seen, spot) || undefined;
}

/**
 * Some pages get a new key while they open, and send that one from then on. It says the same as the old one:
 * who asks. So whatever the page sends there will do.
 */
export function isSameKey(one: string, other: string, spot: Spot): boolean {
  const [[way, key], [same, more]] = [one.split(' '), other.split(' ')];
  const isKey = String(spot) === 'headers,authorization' && key !== undefined && more !== undefined;
  return one === other || (isKey && way === same);
}

interface Options {
  context: BrowserContext;
  /**
   * Opens a page that nobody sees. It stays until `isDone`, or until it has done all that it does by
   * itself. Gives back where it was then.
   */
  visit: (address: string, listen: (page: Page) => void, isDone: Promise<void>) => Promise<string>;
}

/** What it is with everything filled in, and what is good to know about what was lent for it. */
interface Filled<T> {
  filled: T;
  /** Who asks, when a page has lent something. */
  origin?: string;
  /** It was lent before, so it can be too old now. */
  isOld?: boolean;
  forget?: () => void;
}

/**
 * Looks up what only the browser knows. What a page of the site sends by itself is remembered, so it is
 * opened once. It can only go to where that page sends it too, and to the same place there.
 */
export class Lending {
  readonly #options: Options;
  readonly #loans = new Map<string, Promise<Loan>>();

  constructor(options: Options) {
    this.#options = options;
  }

  forget(): void {
    this.#loans.clear();
  }

  /** Nothing that a page has lent is older than `ms` then. */
  async fill<T extends Along>(
    what: T,
    { method, address, ms = Infinity }: { method: string; address: string; ms?: number },
  ): Promise<Filled<T>> {
    const question = { method, url: new URL(address) };
    // All the rest of a form is nothing that a page sends by itself.
    const isLoan = (leaf: Leaf, spot: Spot): leaf is Lent => isLent(leaf) && !isRest(spot);
    const lent = along(what).flatMap(({ leaf, spot }) =>
      isLoan(leaf, spot) ? [{ leaf, spot }] : [],
    );
    if (lent.length === 0) return { filled: what };
    const cookieOf = await this.#cookiesOf(
      address,
      lent.some(({ leaf }) => 'cookie' in leaf),
    );
    const spotsOf = new Map<string, Spot[]>();
    for (const { leaf, spot } of lent) {
      if ('page' in leaf) spotsOf.set(leaf.page, [...(spotsOf.get(leaf.page) ?? []), spot]);
    }
    const since = Date.now() - ms;
    const loans = new Map<string, { key: string; loan: Loan; isOld: boolean }>();
    for (const [page, spots] of spotsOf) {
      loans.set(page, await this.#loan(page, question, spots, since));
    }
    const filled = withAlong(what, (leaf, spot) => {
      if (!isLoan(leaf, spot)) return leaf;
      if ('cookie' in leaf) return cookieOf(leaf.cookie);
      return loans.get(leaf.page)?.loan.values.get(String(spot)) ?? '';
    });
    const all = [...loans.values()];
    const origin = all[0]?.loan.origin;
    if (!origin) return { filled };
    const forget = () => {
      for (const { key } of all) this.#loans.delete(key);
    };
    return { filled, origin, forget, isOld: all.some(({ isOld }) => isOld) };
  }

  /** Several that ask at once wait for the same page. */
  async #loan(page: string, question: Question, spots: Spot[], since: number) {
    const { method, url } = question;
    // A header goes with every question to that host, so one page is enough for all of them.
    const isAny = spots.every(([where]) => where === 'headers');
    const what = isAny ? [] : [method, url.pathname];
    const key = [page, url.origin, ...what, ...spots.map(String)].join(' ');
    const before = this.#loans.get(key);
    const known = await before?.catch(() => undefined);
    if (known && known.at >= since) return { key, loan: known, isOld: true };
    const now = this.#loans.get(key);
    const loan = now && now !== before ? now : this.#borrow(page, question, spots);
    this.#loans.set(key, loan);
    try {
      return { key, loan: await loan, isOld: false };
    } catch (error) {
      if (this.#loans.get(key) === loan) this.#loans.delete(key);
      throw error;
    }
  }

  async #borrow(address: string, question: Question, spots: Spot[]): Promise<Loan> {
    const values = new Map<string, string>();
    const isAll = () => spots.every((spot) => values.has(String(spot)));
    let done = () => {};
    const isThere = new Promise<void>((resolve) => {
      done = resolve;
    });
    const listen = (page: Page) => {
      page.on('request', (request) => {
        for (const spot of spots) {
          const value = values.has(String(spot)) ? undefined : lentBy(request, question, spot);
          if (value) values.set(String(spot), value);
        }
        if (isAll()) done();
      });
    };
    const at = new URL(await this.#options.visit(address, listen, isThere));
    const page = new URL(address);
    if (!sameSite(at.host, page.host)) {
      throw new MatchaError('SITE_CHANGED', `${page.host} sends you on to ${at.host}.`);
    }
    if (isAll()) return { values, origin: at.origin, at: Date.now() };
    const lost = spots.filter((spot) => !values.has(String(spot)));
    const names = lost.map(([_, ...way]) => way.join('.')).join(' and ');
    const isMoved = at.pathname !== page.pathname;
    const { host, pathname } = question.url;
    const problem = `${page.pathname} does not send ${names} to ${host}${pathname} when it opens.`;
    throw new MatchaError(
      'NOT_FOUND',
      isMoved ? `${problem} It leads to ${at.pathname}, so maybe someone has to sign in.` : problem,
      { next: `open ${page.host}${page.pathname}` },
    );
  }

  /** What the site's own code would read in each. */
  async #cookiesOf(address: string, isNeeded: boolean) {
    const cookies = isNeeded ? await this.#options.context.cookies(address) : [];
    return (cookie: string): string => {
      const found = cookies.find((one) => one.name === cookie)?.value;
      if (found) return unwrapped(found);
      const { host } = new URL(address);
      const problem = `${host} has no cookie ${cookie} here yet. It may come with signing in, or with opening the site.`;
      throw new MatchaError('NOT_FOUND', problem, { next: `open ${host}` });
    };
  }
}
