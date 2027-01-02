import { setTimeout as sleep } from 'node:timers/promises';
import {
  dataPage,
  type Example,
  fillIn,
  findAgain,
  isConfirmed,
  isFilledIn,
  type PageKind,
  type Piece,
  Page as Pieces,
  type Reading,
  readBlanks,
  stillReads,
  valuesIn,
} from '@matcha/blanks';
import {
  type Censor,
  type Found,
  type Glance,
  hide,
  hideTokens,
  inPlaceOf,
  mentions,
  type Only,
  tidy,
  type Visit,
} from '@matcha/core';
import { checkAddress } from '@matcha/courier';
import {
  type Along,
  type Asking,
  aboutForm,
  addressOf,
  along,
  buttonOf,
  type Field,
  type FormOf,
  filledForm,
  formWith,
  groupOf,
  isAsSent,
  isItsOwn,
  isLent,
  isPage,
  type PageForm,
  restOf,
  type Sending,
  type Wanted,
  withFields,
  withForm,
  writtenOut,
} from '@matcha/manifest';
import { MatchaError, sameSite } from '@matcha/protocol';
import type { BrowserContext, ElementHandle, Page, Request, Response } from 'playwright-core';
import { BlankPages } from './blank-pages.ts';
import { readAttributes, readElements, type Written } from './elements.ts';
import {
  clearTexts,
  hasChanged,
  hasKept,
  hasSame,
  type Remark,
  type Rest,
  readForm,
  readRemarks,
  readRest,
  textOn,
  textsToShow,
  timesShown,
} from './form.ts';
import { Lending } from './lending.ts';
import { fileIn, Loading, outlineOf } from './loading.ts';
import { type Taken, takePieces } from './pieces.ts';
import { newPage } from './quiet.ts';
import type { Secrets } from './secrets.ts';
import { shut } from './session.ts';
import { steady } from './steady.ts';
import { type Fresh, isDownload } from './tab.ts';

const LOAD_MS = 20_000;
/** Giving up on something that was sent helps nobody, so a slow site has more time for it. */
const SEND_MS = 45_000;
/** From http to https, from example.com to www.example.com, and one more. */
const MOST_HOPS = 4;
/** Longer than for an agent's own tab: nobody is looking, so half a page would pass for all of it. */
const SETTLE_MS = 10_000;
/** Something is not there, so give the page more time to bring it. */
const SURE_MS = 300;
/** Some sites load the main part last. */
const LATE_MS = 3_000;
/** When it is all there, but the page says two things, waiting rarely helps. */
const DOUBT_MS = 600;
/** What a page has lent can be too old. For what is sent only once, that would be a pity. */
const LENT_MS = 5 * 60_000;
const BIGGEST_BODY = 10_000_000;
/** Forms to name, and letters about them, for someone who did not ask for it. */
const MOST_FORMS = 3;
const MOST_OF_FORM = 1_500;
/** What a page says went wrong, and letters of each. */
const MOST_REMARKS = 3;
/** What a site says about what was sent comes first. */
const LOUDEST: Remark['is'][] = ['error', 'alert', 'note', 'color'];
const MOST_OF_REMARK = 300;
/** How much of the words before something is enough to find it by. */
const BEFORE = 60;
/** Enough for long lists, without hammering a site. */
const MOST_PAGES = 10;
const NEXT = /^(next( page)?|older( posts)?|more)?\s*[›»→>]?$/i;

const SIGN_IN = 'input[type=password]:visible, input[autocomplete~=username]:visible';

interface Options {
  context: BrowserContext;
  secrets: Secrets;
  censor: Censor;
  allowPrivate: boolean;
}

/** What is asked, and by which program, if it is one. */
type For<T extends Asking | Sending> = Omit<T, 'do' | 'fields'> & { only?: Only | undefined };

/** A program has only the sites that it names. Another part of the same one, like blog.example.com, is not among them. */
const isAmong = (only: Only | undefined, address: string): boolean =>
  !only?.isStrict || only.sites.some((site) => isItsOwn(site, address));

/** What to say about a place that a site sends a question on to, when it doesn't go there. */
function whyNot(next: string, host: string, only: Only | undefined): string | undefined {
  if (!sameSite(new URL(next).host, host)) return '';
  return isAmong(only, next) ? undefined : ' Is it meant to go there? Then name it at the top too.';
}

/** Reads blanks, in pages of its own that the agent never sees. */
export class Reader {
  readonly #options: Options;
  readonly #blank: BlankPages;
  readonly #lending: Lending;

  constructor(options: Options) {
    this.#options = options;
    this.#blank = new BlankPages(options.context);
    const visit = (address: string, listen: (page: Page) => void, isDone: Promise<void>) =>
      this.#inPage(async (page) => {
        const loading = new Loading(page);
        listen(page);
        const rest = async () => {
          await this.#go(page, address);
          await loading.settle(SETTLE_MS, { quiet: SURE_MS });
          await sleep(LATE_MS);
        };
        await Promise.race([isDone, rest()]);
        return page.url();
      });
    this.#lending = new Lending({ context: options.context, visit });
  }

  /** Turns a page that is open into pieces. */
  async take(page: Page, marked: ElementHandle[] = []) {
    const taken = await page.evaluate(takePieces, { marked } as never);
    return { page: await this.#piecesOf(taken), marked: taken.marked };
  }

  /** Nothing is read before the secrets are taken out. */
  #hideText = async (text: string, from: string) => {
    const { secrets } = this.#options;
    const safe = hideTokens(hide(text, await secrets.toHide()).value);
    return secrets.censored(safe, [from]);
  };

  /** All the words of a page at once: hiding them one by one takes far longer. */
  async #hidePieces(pieces: Piece[], from: string): Promise<Piece[]> {
    const veil = this.#options.censor.at([from]);
    const list = await this.#options.secrets.toHide();
    // This is compared with the same page on another day, and then the numbers are others.
    const safe = (text: string) =>
      veil.hide(hideTokens(hide(text, list).value).replaceAll(/\[hidden h\d+: /g, '[hidden: '))
        .value;
    const texts = pieces.flatMap(({ name, text = '', before = '', link = '', filled = '' }) => [
      ...[name, text, before, link, filled],
    ]);
    const joined = safe(texts.join('\n')).split('\n');
    const all = joined.length === texts.length ? joined : texts.map(safe);
    const hidesImages = veil.hides('image');
    return pieces.map((piece, index) => {
      const [name = '', text, before, link, filled] = all.slice(index * 5, index * 5 + 5);
      // Only now, because half a secret is not recognised.
      const justBefore = before?.slice(-BEFORE);
      const { in: around, nth, state, choice } = piece;
      return {
        ...{ name, in: around, nth },
        ...(state && { state }),
        ...(choice && { choice }),
        ...(filled && { filled }),
        ...(text && { text }),
        ...(justBefore && { before: justBefore }),
        ...(link && { link: isShown(piece) || !hidesImages ? link : inPlaceOf('image') }),
      };
    });
  }

  /** Addresses hold secrets now and then, and what is in them can be learned too. */
  async #piecesOf({ url, pieces }: Pick<Taken, 'url' | 'pieces'>) {
    const [safe, address] = await Promise.all([
      this.#hidePieces(pieces, url),
      this.#hideText(url, url),
    ]);
    return new Pieces(plainAddress(URL.canParse(address) ? address : new URL(url).origin), safe);
  }

  /**
   * The quickest way that gives everything: the site's own data, then the page as the site sends
   * it, then the page as the browser draws it. The last one always counts.
   */
  async read(visit: Visit): Promise<Found> {
    const [kind] = visit.kinds;
    const isForm = visit.names.some((name) => {
      const blank = kind?.blanks[name];
      return blank && isFilledIn(blank);
    });
    const quick = kind && !isForm && (await this.#quickly(kind, visit));
    return quick || this.#inPage((page) => this.#drawn(page, visit));
  }

  async #quickly(kind: PageKind, visit: Visit): Promise<Found | undefined> {
    const found = await this.#fromData(kind, visit).catch(() => undefined);
    if (found || !kind.finished) return found;
    return this.#blank
      .on(visit.address, (page) => this.#fromSent(page, kind, visit))
      .catch(() => undefined);
  }

  /** Looks at a page that nothing is known about. */
  async glance(address: string, words: string[]): Promise<Glance> {
    return this.#inPage(async (page) => {
      const loading = new Loading(page);
      const answer = await this.#go(page, address);
      const status = answer?.status();
      const { secrets } = this.#options;
      const look = async () => {
        const url = page.url();
        const from = () => page.frames().map((frame) => frame.url());
        const before = from();
        const read = await outlineOf(page);
        const outline = await secrets.censored(read, [...before, ...from()]);
        secrets.knows(url.replace(/[?#].*/, ''));
        // It could be on its way to another site. And nobody can come back for what is in a box here.
        const here = page.url() === url ? [url] : [];
        await secrets.numberOn(outline, async (keys) =>
          keys.map(({ frame, ...key }) => ({ ...key, from: frame === undefined ? here : [] })),
        );
        const { value } = hide(hideTokens(outline), await secrets.toHide());
        return secrets.quiet(tidy(value, url, { show: secrets.say }));
      };
      const missing = (lines: string[]) => {
        const text = lines.join('\n');
        return words.filter((word) => !mentions(text, word)).length;
      };
      await loading.settle(SETTLE_MS);
      let lines = await look();
      if (missing(lines) > 0 && (status ?? 200) < 400) {
        await loading.settle(SETTLE_MS, { quiet: SURE_MS });
        lines = await look();
        const late = missing(lines) === words.length ? LATE_MS : DOUBT_MS;
        for (const end = Date.now() + late; missing(lines) > 0 && Date.now() < end; ) {
          await sleep(300);
          lines = await look();
        }
      }
      const url = await this.#hideText(page.url(), page.url());
      return { url, title: await this.#titleOf(page), status, lines };
    });
  }

  /** Is what a page says also in what the site sends? For learning which way is quickest. */
  async sent(address: string, check: (page: Pieces) => boolean): Promise<boolean> {
    return this.#blank
      .on(address, async (page) => {
        const { found } = await this.#fetchPage(page, address);
        return found !== undefined && check(found);
      })
      .catch(() => false);
  }

  /** What a site's data says, asked from an empty page on the same host. */
  async data(address: string): Promise<Pieces | undefined> {
    const place = this.#check(address);
    const answer = await this.#blank.on(place, (page) => this.#fetch(page, place));
    return answer?.status === 200 ? this.readData(address, answer.text) : undefined;
  }

  /**
   * Asks for data the way the site's own pages do, with its cookies. It comes from an empty page on the
   * same host, so no other site has to allow it, and no code of the site is there to see it.
   */
  async ask({ address, method: how, only, ...what }: For<Asking>, comesFrom = '/') {
    const method = how ?? 'GET';
    const place = this.#check(address);
    const { host } = new URL(place);
    // Many sites send you on from example.com to www.example.com, and a question can't follow there.
    let next: string | undefined = place;
    for (let hops = 0; next && hops < MOST_HOPS; hops++) {
      const at: string = next;
      next = undefined;
      const { from, how, to, isOld, forget } = await this.#ready(what, {
        ...{ method, address: at, only },
      });
      const ask = async (page: Page) => {
        // Nothing else is asked from there, so another place is where the site sends the question.
        const { origin } = new URL(at);
        const follow = (request: Request) => {
          if (new URL(request.url()).origin !== origin) next = request.url();
        };
        page.on('request', follow);
        const asked = this.#fetch(page, to, { ...how, referrer: comesFrom });
        return asked.finally(() => page.off('request', follow));
      };
      const answer = await this.#blank.on(from.page, ask, from.host);
      if (answer && REFUSED.includes(answer.status)) {
        forget?.();
        if (isOld) {
          next = at;
          continue;
        }
      }
      if (answer) return { ...answer, url: withoutLent(answer.url, what) };
      const why = next && whyNot(next, host, only);
      if (next && why !== undefined) {
        const problem = `${host} sends this on to ${new URL(next).host}.${why}`;
        throw new MatchaError('SITE_CHANGED', problem);
      }
      next = next && this.#check(sentOn(next, to, at));
    }
    throw new MatchaError('SITE_CHANGED', `${host} did not answer.`);
  }

  /**
   * Makes data of a page that has none, with the elements in it by their selectors. Without `wanted` it is
   * everything that someone could want to know. `hides` hides what nobody may see in such data.
   */
  async elements(
    html: string,
    url: string,
    {
      wanted,
      texts,
      hides,
    }: {
      wanted?: Wanted | undefined;
      texts?: string[];
      hides?: (data: Record<string, string>[]) => Promise<unknown>;
    } = {},
  ): Promise<Written> {
    const read = async (page: Page) => {
      const hidden =
        hides && wanted && looksInside(wanted) ? await swapsFor(page, html, hides) : [];
      return page.evaluate(readElements, { html, url, wanted, texts, hidden });
    };
    const answer = await this.#blank.on(url, read);
    if ('data' in answer) return answer.data;
    throw new MatchaError('BAD_INPUT', answer.problem, { next: 'docs data' });
  }

  /** What pages have lent so far says who was signed in then. */
  forgetLoans(): void {
    this.#lending.forget();
  }

  /** The form on a page that has most of these names in it. Nothing of that page runs. */
  form(html: string, url: string, names: string[]): Promise<Field[]> {
    return this.#blank.on(url, (page) => page.evaluate(readForm, { html, names }));
  }

  /** All that a browser would send for the form of this page that goes there, when nobody has touched it. */
  async untouched(fresh: Fresh, to: string, names: string[]): Promise<Rest | undefined> {
    const all = await this.#formsOf(fresh, to);
    return all[formWith(all, names)?.at ?? -1];
  }

  #formsOf({ html, url }: Fresh, to?: string): Promise<Rest[]> {
    return this.#blank.on(url, (page) => page.evaluate(readRest, { html, url, to }));
  }

  /**
   * Something on a page without what nobody may see of it, for comparing it with what someone says. What is a secret
   * there is only clear with all the words of that page, so it needs all of it.
   */
  async #seen<T>(data: T, { html, url }: Fresh): Promise<T> {
    const { secrets } = this.#options;
    return secrets.censored(await secrets.without(data, html), [url]);
  }

  /** The same for what an agent gets to read. A new key in there has a number, so that it can be saved. */
  async #shown<T extends object>(data: T, fresh: Fresh): Promise<T> {
    if (Object.keys(data).length === 0) return data;
    await this.#options.secrets.numberIn(fresh.html, [fresh.url], data);
    return this.#seen(data, fresh);
  }

  /** The page at this address, the way it is now. */
  async #pageNow(page: string, only?: Only): Promise<Fresh> {
    // Like someone who has its address, and comes from nowhere. Many forms remember where that was, and lead back.
    const asked = { address: page, headers: { accept: A_PAGE }, only };
    const { status, text: html, url } = await this.ask(asked, NOWHERE);
    if (status < 400) return { html, url };
    const { host, pathname } = new URL(page);
    const problem = `${pathname} answered ${status}, so there is no form, and nothing was sent.`;
    throw new MatchaError('NOT_FOUND', problem, { next: `open ${host}${pathname}` });
  }

  /** The form there that has these in it, and goes to this address, when one is given. */
  async #formAt(
    { page, fields, isSure }: FormOf,
    only: Only | undefined,
    to?: string,
  ): Promise<{ form: FormNow; seen: PageForm }> {
    const fresh = await this.#pageNow(page, only);
    const forms = await this.#formsOf(fresh, to);
    const all = forms.map(withoutValues);
    const shown = isSure ? await this.#seen(all, fresh) : all;
    const best = formWith(forms, Object.keys(fields), shown);
    const [form, seen] = [forms[best?.at ?? -1], shown[best?.at ?? -1]];
    if (!best || !form || !seen) {
      const which = to ? `for ${new URL(to).pathname}` : 'that can be sent without its code';
      return noForm(page, fresh, which);
    }
    if (isSure && best.others > 0) {
      const problem = `there are ${best.others + 1} that have all of this. Name something that only one of them has, or do it on the page.`;
      return this.#notThat(page, problem);
    }
    // Whoever watched the page send it knows what the site calls all of that.
    const isKnown = isSure || isAsSent(seen, fields);
    return { form: { ...form, ...fresh }, seen: isKnown ? seen : await this.#seen(seen, fresh) };
  }

  /** What someone says about a form, in what the site calls it. */
  async #filledIn(rest: FormOf, only: Only | undefined, to?: string) {
    const { form, seen } = await this.#formAt(rest, only, to);
    const put = filledForm(form, rest.fields, rest.isSure === true, seen);
    return 'problem' in put ? this.#notThat(rest.page, put.problem) : { ...put, form, seen };
  }

  async #notThat(page: string, problem: string): Promise<never> {
    const { host, pathname } = new URL(page);
    const why = await this.#hideText(`Nothing was sent. The form on ${pathname}: ${problem}`, page);
    throw new MatchaError('NOT_FOUND', why.slice(0, 2 * MOST_OF_FORM), {
      next: `open ${host}${pathname}`,
    });
  }

  /** The form of a page, filled in, and where its button sends it. */
  async #formOf({ page, fields }: FormOf, only: Only | undefined) {
    const put = await this.#filledIn({ page, fields, isSure: true }, only);
    const { form, seen } = put;
    const its = buttonOf(form, put.pressed, seen);
    if ('problem' in its) return this.#notThat(page, its.problem);
    const { button } = its;
    const to = this.#check(button?.to ?? form.to);
    const why = whyNot(to, new URL(page).host, only);
    if (why !== undefined) {
      return this.#notThat(
        page,
        `it goes to ${new URL(to).host}, and Matcha does not go there.${why}`,
      );
    }
    const pairs: Rest['pairs'] = [
      ...form.pairs,
      ...(button?.name ? [[button.name, button.value] as [string, string]] : []),
    ];
    return { form: { ...form, pairs }, fields: put.all, to };
  }

  /** The forms of a page, with the step that sends them. Undefined when there is nothing to fill in. */
  async formsOn(html: string, url: string): Promise<string | undefined> {
    const all = (await this.#formsOf({ html, url })).filter(({ fields }) => fields.length > 0);
    if (all.length === 0) return undefined;
    const { pathname, search } = new URL(url);
    const address = JSON.stringify(await this.#hideText(pathname + search, url));
    const shown = await this.#shown(all.slice(0, MOST_FORMS), { html, url });
    const names = shown.map(aboutForm).join('. Or with ');
    const text = `To fill in a form there and send it: send(${address}, { … }), with ${names}`;
    return text.slice(0, MOST_OF_FORM);
  }

  /**
   * What became of a form. Only its own page is proof, when that has now what was sent. Where a site led on to is
   * none: many repeat what they did not take. So this says what is there, and what the site says, in any case.
   *
   * For one that is learned, others look at what came too, so this only says if it is in the form now.
   */
  async #fateOf(rest: FormOf, sent: Form & { came: Fresh; hasLed: boolean }): Promise<Fate> {
    const { before, came, hasLed, only } = sent;
    const { page, fields, isSure } = rest;
    const pathOf = (address: string) => new URL(address).pathname;
    const isAtForm = !hasLed || [page, before.url].map(pathOf).includes(pathOf(came.url));
    if (!isSure && !isAtForm) return {};
    const now = await this.#pageNow(page, only).catch(() => undefined);
    const [was, is, later] = await this.#blank.on(came.url, async (blank) => [
      await blank.evaluate(readRemarks, before.html),
      await blank.evaluate(readRemarks, came.html),
      await blank.evaluate(readRemarks, now?.html ?? ''),
    ]);
    const old = new Set(was.remarks.map(({ as }) => as));
    const isNew = ({ as }: Remark) => !old.has(as) && old.add(as);
    const news = [
      ...is.remarks.filter(isNew).map((one) => ({ ...one, on: came })),
      ...later.remarks.filter(isNew).map((one) => ({ ...one, on: now ?? came })),
    ];
    const isSaid = (what: Remark['is']) => news.some((one) => one.is === what);
    const isNo = isSaid('error');
    const asksPassword = is.asksPassword && !was.asksPassword;
    if (!isSure) {
      const isLoud = isNo || isSaid('alert') || asksPassword;
      return {
        isKept: now !== undefined && (await this.#keeps(rest, sent, now, isLoud)) !== 'not',
      };
    }
    // What is hidden in there is never compared. Otherwise whoever guesses it would hear that.
    const safe = { ...sent, before: await this.#seenIn(before, fields, before) };
    const kept = now ? await this.#keeps(rest, safe, now, isNo) : 'not';
    // Its address can be another one now, like "?error=1", and without its form it is another page, like "Thank you".
    const there = isAtForm ? await this.#formsOf(came) : [];
    const best = formWith(there, Object.keys(fields));
    const back = best?.isWhole ? there[best.at] : undefined;
    const isTaken = kept === 'changed' && !(back && isNo);

    // A word in some color can be about anything, and when it was taken that is not worth a line.
    const said = LOUDEST.flatMap((what) => news.filter((one) => one.is === what))
      .filter((one) => !isTaken || one.is !== 'color')
      .slice(0, MOST_REMARKS);
    const remarks: string[] = [];
    for (const on of new Set(said.map((one) => one.on))) {
      const texts = said.filter((one) => one.on === on).map(({ text }) => text);
      remarks.push(...(await this.#shown(texts, on)).map(short));
    }
    if (isTaken) return { isTaken, ...(remarks.length > 0 && { remarks }) };
    // Back at the form without a word, or with something in it that nobody else gets to see there: it was not taken.
    const isLost = async () =>
      kept === 'not' &&
      back !== undefined &&
      (news.length === 0 || hasKept(await this.#seenIn(back, fields, came), fields));
    const isShown = !back && (await this.#showsNow(clearTexts(safe.before, fields), before, came));
    return {
      remarks,
      ...(kept === 'same' && { isSame: true }),
      ...(isShown && { isShown }),
      ...(asksPassword && { asksPassword }),
      ...(!isNo && !(await isLost()) && { leadsOn: true }),
    };
  }

  /** A form without what nobody may see in these fields. */
  async #seenIn<T extends Rest>(form: T, fields: FormOf['fields'], fresh: Fresh): Promise<T> {
    const its = form.pairs.filter(([name]) => Object.hasOwn(fields, name));
    return { ...form, pairs: await this.#seen(its, fresh) };
  }

  /** Does a page show all of these now, and not as often before? */
  async #showsNow(texts: string[], before: Fresh, now: Fresh): Promise<boolean> {
    if (texts.length === 0) return false;
    // What is hidden there is no proof of anything. It would tell someone that they have guessed it.
    const isHidden = JSON.stringify(await this.#seen(texts, now)) !== JSON.stringify(texts);
    if (isHidden) return false;
    const [old, shown] = await this.#blank.on(now.url, async (page) => [
      await page.evaluate(timesShown, { html: before.html, texts }),
      await page.evaluate(timesShown, { html: now.html, texts }),
    ]);
    return texts.every((_, at) => (shown[at] ?? 0) > (old[at] ?? 0));
  }

  /** Was it saved? The form says what is there `now`, whoever asks. Or its page shows what it did not show `before`. */
  async #keeps(
    { fields, isSure }: FormOf,
    { to, before }: Form,
    now: Fresh,
    isNo: boolean,
  ): Promise<'changed' | 'same' | 'not'> {
    const found = await this.untouched(now, to, Object.keys(fields));
    if (!found) return 'not';
    const form = isSure ? await this.#seenIn(found, fields, now) : found;
    if (hasKept(form, fields)) return hasChanged(before, form, fields) ? 'changed' : 'same';
    const texts = textsToShow(form, fields);
    return texts && !isNo && (await this.#showsNow(texts, before, now)) ? 'changed' : 'not';
  }

  /** What a page says that came back, for whoever looks for some words there. Nothing of that page runs. */
  async said(html: string, url: string): Promise<{ has: (words: string[]) => boolean }> {
    const text = await this.#blank.on(url, (page) => page.evaluate(textOn, html));
    // Hide first. Otherwise words that are found would tell what a secret is.
    const { secrets } = this.#options;
    const said = inOneLine(await secrets.censored(await secrets.without(text, html), [url]));
    return { has: (words) => words.every((one) => said.includes(inOneLine(one))) };
  }

  /**
   * What the page needs to ask it. Another host is asked by the page that has lent something for it, so
   * it is up to that host if the page may read the answer, like always.
   */
  async #ready(
    { headers, query, body }: Along,
    {
      only,
      form: given,
      ...where
    }: {
      method: string;
      address: string;
      ms?: number;
      only: Only | undefined;
      /** The form that is meant, when someone has looked at it already, and has put in there what it gets. */
      form?: FormNow | undefined;
    },
  ) {
    const { method, address } = where;
    const what = { headers, ...(query && { query }), ...(body !== undefined && { body }) };
    const { filled, origin, ...lent } = await this.#lending.fill(what, where);
    const isOther = origin !== undefined && !sameSite(new URL(origin).host, new URL(address).host);
    if (origin && !isAmong(only, origin)) {
      const { host } = new URL(origin);
      throw new MatchaError(
        'SITE_CHANGED',
        `The page that should lend something is on ${host} now.`,
      );
    }
    const said = restOf(filled);
    const put = said && !given ? await this.#filledIn(said, only, address) : undefined;
    const form = said && (given ?? put?.form);
    const rest = form && { ...said, ...(put && { fields: put.all }) };
    const written = writtenOut(
      rest
        ? withForm(filled.body, groupOf(form.pairs), rest.fields, given?.isInParts)
        : filled.body,
    );
    const named = Object.entries(filled.headers).map(([name, value]) => [
      name.toLowerCase(),
      value,
    ]);
    const how: How = {
      method,
      headers: {
        ...(written && { 'content-type': written.type }),
        ...(form && { accept: A_PAGE }),
        ...(Object.fromEntries(named) as Record<string, string>),
      },
      ...(written && { body: written.text }),
      credentials: isOther ? 'omit' : 'include',
    };
    const to = addressOf({ address, ...(filled.query && { query: filled.query }) });
    const from = { page: isOther ? origin : address, ...(isOther && { host: new URL(to).origin }) };
    if (isOther && this.#options.allowPrivate) {
      // Chromium does not know where our empty page is from, and keeps such a one off this computer.
      const about = { origin };
      await this.#options.context.grantPermissions(['local-network-access'], about);
    }
    return { from, to, how, rest, form, ...lent };
  }

  /**
   * Sends something the way the site's own pages do, and only once. The browser goes along with nothing
   * here: where the site sends it on to, says if it was taken already, or has to go there instead.
   *
   * With `same`, that has to be in the form of the page. If it has something else there, nothing is sent.
   */
  async send(
    { address, method, only, isOfPage, ...wanted }: For<Sending>,
    same: Record<string, string> = {},
  ): Promise<Answered> {
    const { host } = new URL(this.#check(address));
    const its = restOf(wanted);
    const ready = isOfPage && its ? await this.#formOf(its, only) : undefined;
    const what = ready ? withFields(wanted, ready.fields) : wanted;
    const first = ready?.to ?? this.#check(address);
    let at = first;
    for (let hops = 0; hops < MOST_HOPS; hops++) {
      const { from, how, to, rest, form, forget } = await this.#ready(what, {
        ...{ method, address: at, ms: LENT_MS, only, form: ready?.form },
      });
      if (form && !hasSame(form.pairs, same))
        return { url: at, status: 0, text: '', isOther: true };
      const referrer = rest ? rest.page : '/';
      const send = (page: Page) => this.#sendFrom(page, to, { ...how, referrer });
      const { to: on, ...answer } = await this.#blank.on(from.page, send, from.host);
      const { status } = answer;
      if (REFUSED.includes(status)) forget?.();
      if (on === undefined) {
        const url = withoutLent(answer.url, what);
        // No other page came, so only the form itself can tell.
        const isShown = ready && rest && form && status < 400 && isPage(answer.text);
        const came = { html: answer.text, url };
        const sent = { to: first, only, before: form as FormNow, came, hasLed: false };
        return { ...answer, url, ...(isShown && { fate: await this.#fateOf(rest, sent) }) };
      }
      const next = new URL(on, to);
      const why = whyNot(next.href, host, only);
      if (why !== undefined) {
        const unsure = `${new URL(at).host} sends this on to ${next.host}, and Matcha does not go there.${why}`;
        return { url: at, status, text: '', unsure };
      }
      // These two mean that it was not taken here. Others mean it when only the host is another one.
      if (status !== 307 && status !== 308 && !isTwin(next, new URL(to))) {
        // It was taken, and what came of it is there. The browser would go and look too.
        const { 'content-type': _, ...headers } = how.headers;
        const seen = await this.ask({ address: next.href, headers, only }).catch(() => undefined);
        if (seen && seen.status < 400) {
          // Many sites lead back to the form when it was taken, and also when it was not.
          const came = { html: seen.text, url: seen.url };
          const sent = form && { to: first, only, before: form, came, hasLed: true };
          return {
            ...seen,
            hasLed: true,
            ...(rest && sent && { fate: await this.#fateOf(rest, sent) }),
          };
        }
        const why = seen ? `answered ${seen.status}` : 'did not open';
        const unsure = `${host} shows what came of it on another page, and that one ${why}.`;
        return { url: next.href, status, text: '', unsure };
      }
      at = this.#check(sentOn(next.href, to, at));
    }
    throw new MatchaError('SITE_CHANGED', `${host} only sends this on to somewhere else.`);
  }

  async #sendFrom(
    page: Page,
    address: string,
    { method, ...rest }: How,
  ): Promise<Answered & { to?: string }> {
    const { host } = new URL(address);
    let why = '';
    let answer: { status: number; to: string | undefined } | undefined;
    const failed = (request: Request) => {
      if (!request.redirectedFrom()) why = request.failure()?.errorText ?? '';
    };
    const answered = (response: Response) => {
      if (response.request().method() !== method) return;
      answer ??= { status: response.status(), to: response.headers().location };
    };
    page.on('requestfailed', failed).on('response', answered);
    const got = await page
      .evaluate(
        async ({ address, timeout, headers, ...rest }) => {
          const signal = AbortSignal.timeout(timeout);
          const from = { redirect: 'manual', cache: 'no-store' } as const;
          const said = { accept: 'application/json, text/plain, */*', ...headers };
          const response = await fetch(address, { ...rest, headers: said, ...from, signal });
          return { url: response.url, status: response.status, text: await response.text() };
        },
        { address, method, ...rest, timeout: SEND_MS },
      )
      .catch(() => undefined)
      .finally(() => page.off('requestfailed', failed).off('response', answered));
    const { status = 0, to } = answer ?? {};
    if (status >= 300 && status < 400 && to) return { url: address, status, text: '', to };
    if (got && got.text.length <= BIGGEST_BODY) return { ...got, status: got.status || status };
    if (NEVER_LEFT.test(why)) {
      throw new MatchaError('SITE_CHANGED', `${host} could not be reached, so nothing was sent.`);
    }
    const unsure = got
      ? `The answer of ${host} was too big to read.`
      : status > 0
        ? `${host} answered ${status}, and then the connection broke off.`
        : `${host} did not answer.`;
    return { url: address, status, text: '', unsure };
  }

  /** Looks up known answers, to find where a new design put them. */
  async findAgain(kind: PageKind, names: string[], origin: string): Promise<PageKind | undefined> {
    const known = kind.examples.filter(({ values }) => names.some((name) => values[name]));
    const pages = await Promise.all(
      known.slice(0, 2).map((example) => this.#drawExample(example, origin).catch(() => undefined)),
    );
    const good = pages.filter((one) => one !== undefined);
    const lost = names.filter((name) =>
      good.every(({ page, example }) => !stillReads(kind, page, example, name)),
    );
    if (lost.length === 0) return undefined;
    return findAgain(kind, lost, good, new Date().toISOString().slice(0, 10));
  }

  async #drawExample(example: Example, origin: string) {
    return this.#inPage(async (page) => {
      const loading = new Loading(page);
      await this.#go(page, origin + example.address);
      await loading.settle(SETTLE_MS, { quiet: SURE_MS });
      return { page: (await this.take(page)).page, example };
    });
  }

  async #fromData(kind: PageKind, visit: Visit): Promise<Found | undefined> {
    const { data } = kind;
    if (!data || !visit.names.every((name) => isConfirmed(data.blanks[name]))) return undefined;
    const place = fillIn(data.address, visit.values);
    const { protocol, host } = new URL(visit.address);
    if (!place || (data.host && !sameSite(data.host, host))) return undefined;
    const found = await this.data(`${protocol}//${data.host ?? host}${place}`);
    const reading = found && readBlanks(found, data.blanks, visit.names);
    if (!reading || !isWhole(reading) || reading.apart.length > 0) return undefined;
    // Data doesn't say if there are more pages, so a long list has to come from the pages.
    if (visit.limit !== undefined && reading.rows.length < visit.limit) return undefined;
    const rows = reading.rows.slice(0, visit.limit);
    const more = reading.rows.length > 0;
    return { ...reading, rows, more, notices: [], url: visit.address, by: 'data', kind: 0 };
  }

  async #fromSent(page: Page, kind: PageKind, visit: Visit): Promise<Found | undefined> {
    const get = async (address: string) => (await this.#fetchPage(page, address)).found;
    const { found, moved } = await this.#fetchPage(page, this.#check(visit.address));
    const first = found ?? moved;
    if (!first) return undefined;
    // Sites send old addresses on to new ones. What came is a whole page, so read it as what it is.
    const kinds = [...visit.kinds, ...(visit.others ?? [])];
    const at = found ? 0 : kinds.findIndex(({ address }) => valuesIn(address, first.address));
    const here = found ? kind : kinds[at];
    const reading = here?.finished && readBlanks(first, here.blanks, visit.names);
    if (!reading || !isWhole(reading)) return undefined;
    const list = await this.#readOn(first, reading, here, visit, get);
    return { ...reading, ...list, url: first.address, by: 'finished', kind: at };
  }

  async #drawn(page: Page, visit: Visit): Promise<Found> {
    const loading = new Loading(page);
    let status: number | undefined;
    const fits = (url: string) => visit.kinds.some(({ address }) => valuesIn(address, url));
    const isDoubt = (now: Pieces) =>
      readAll(now).some(({ missing }) => Object.values(missing).every(({ length }) => length > 0));
    const draw = async (address: string, isDone: (page: Pieces) => boolean) => {
      await loading.watch();
      status = (await this.#go(page, address))?.status();
      // Everything there already? Then there is no need to wait for the last picture.
      await loading.settle(SETTLE_MS);
      let now = (await this.take(page)).page;
      if (isDone(now)) return now;
      await loading.settle(SETTLE_MS, { quiet: SURE_MS });
      // Refused, or sent on to some other page? Then nothing more is coming.
      const isRefused = (status ?? 200) >= 400;
      const late = isRefused || !fits(now.address) ? 0 : isDoubt(now) ? DOUBT_MS : LATE_MS;
      for (const end = Date.now() + late; ; await sleep(300)) {
        now = (await this.take(page)).page;
        if (isDone(now) || Date.now() >= end) return now;
      }
    };
    const isHere = ({ address }: Pieces) =>
      sameSite(new URL(address).host, new URL(visit.address).host);
    // Another site's words are not an answer about this one.
    const readAll = (now: Pieces) =>
      visit.kinds.map(({ blanks }) => readBlanks(now, isHere(now) ? blanks : {}, visit.names));
    const first = await draw(visit.address, (now) => readAll(now).some(isWhole));
    const all = readAll(first);
    const best = Math.max(0, all.findIndex(isWhole));
    const reading = all[best] ?? readBlanks(first, {}, visit.names);
    const title = await this.#titleOf(page);
    // Sent to a sign-in page? Its heading is not the title of anything.
    const isNothing = Object.keys(reading.missing).length === visit.names.length;
    const asks = (isNothing || !fits(first.address)) && (await page.locator(SIGN_IN).count()) > 0;
    const signed_out = asks || status === 401;
    if (signed_out) {
      const missing = Object.fromEntries(visit.names.map((name) => [name, []]));
      const nothing = { values: {}, rows: [], missing, apart: [], more: false, notices: [] };
      return { ...nothing, url: first.address, title, status, by: 'page', kind: best, signed_out };
    }
    const found = {
      ...reading,
      url: first.address,
      title,
      status,
      by: 'page' as const,
      kind: best,
    };
    if (!isWhole(reading)) {
      return { ...found, more: false, notices: [] };
    }
    const kind = visit.kinds[best];
    if (!kind) return { ...found, more: false, notices: [] };
    const isDone = (now: Pieces) => isWhole(readBlanks(now, kind.blanks, visit.names));
    return {
      ...found,
      ...(await this.#readOn(first, reading, kind, visit, (address) => draw(address, isDone))),
    };
  }

  /** Reads the pages after this one, until there are enough rows. */
  async #readOn(
    first: Pieces,
    reading: Reading,
    kind: PageKind,
    { names, limit }: Visit,
    get: (address: string) => Promise<Pieces | undefined>,
  ): Promise<Pick<Found, 'rows' | 'more' | 'notices'>> {
    const { rows } = reading;
    if (rows.length === 0) return { rows, more: false, notices: [] };
    const seen = new Set([first.address]);
    let next = nextPage(first, kind, seen);
    if (limit === undefined) return { rows, more: next.isThere, notices: [] };
    while (next.link && rows.length < limit && seen.size < MOST_PAGES) {
      const { link } = next;
      seen.add(link);
      const page = await get(link).catch(() => undefined);
      const more = page && readBlanks(page, kind.blanks, names).rows;
      if (!page || !more?.length) {
        const notices = [`The page after row ${rows.length} could not be read: ${link}`];
        return { rows, more: true, notices };
      }
      rows.push(...more);
      next = nextPage(page, kind, seen);
    }
    const isShort = rows.length < limit && next.isThere;
    const notices = isShort ? ['There is a next page, but this is as far as Matcha reads.'] : [];
    return { rows: rows.slice(0, limit), more: rows.length > limit || next.isThere, notices };
  }

  /** The page there. Or the one on the same site that it leads to, and that can be anything. */
  async #fetchPage(page: Page, address: string): Promise<{ found?: Pieces; moved?: Pieces }> {
    const asked = { fetch: { address, timeout: LOAD_MS, biggest: BIGGEST_BODY } };
    const taken = await page.evaluate(takePieces, asked);
    const [wanted, got] = [new URL(address), new URL(taken.url)];
    if (taken.status !== 200 || got.host !== wanted.host) return {};
    const pieces = await this.#piecesOf(taken);
    return got.pathname === wanted.pathname ? { found: pieces } : { moved: pieces };
  }

  /** Nothing when there was no answer, or one that leads to another host. */
  async #fetch(page: Page, address: string, how: Partial<How> = {}) {
    // The page only knows that it failed, and the browser also why.
    let why: string | undefined;
    const failed = (request: Request) => {
      why = request.failure()?.errorText;
    };
    page.on('requestfailed', failed);
    const ask = async () => {
      why = undefined;
      const answer = await this.#askFrom(page, address, how);
      if (!answer && why) throw new Error(why);
      return answer;
    };
    const answer = await steady(ask)
      .catch((error: unknown) => {
        if (!why) throw error;
        return undefined;
      })
      .finally(() => page.off('requestfailed', failed));
    if (!answer || answer.text.length <= BIGGEST_BODY) return answer;
    throw new MatchaError('NOT_SUPPORTED', 'The answer was too big.');
  }

  async #askFrom(page: Page, address: string, how: Partial<How>) {
    return page.evaluate(
      async ({ address, timeout, headers, ...rest }) => {
        const signal = AbortSignal.timeout(timeout);
        const from = { credentials: 'include', cache: 'no-store' } as const;
        const accept = 'application/json, text/plain, text/html;q=0.9, */*;q=0.8';
        const said = { accept, ...headers };
        try {
          const response = await fetch(address, { ...from, ...rest, headers: said, signal });
          const type = response.headers.get('content-type') ?? '';
          return { url: response.url, status: response.status, type, text: await response.text() };
        } catch {
          return undefined;
        }
      },
      // The empty page itself is nothing that the site knows.
      { address, referrer: '/', ...how, timeout: LOAD_MS },
    );
  }

  async readData(address: string, body: string): Promise<Pieces | undefined> {
    try {
      return dataPage(address, JSON.parse(await this.#hideText(body, address)));
    } catch {
      return undefined;
    }
  }

  #titleOf = async (page: Page) => this.#hideText(await page.title().catch(() => ''), page.url());

  #check = (address: string) => checkAddress(address, this.#options.allowPrivate);

  /** What is there can also be a file, and there is nothing to read in most of those. */
  async #go(page: Page, address: string) {
    const isFile = () =>
      new MatchaError('NOT_SUPPORTED', 'That is a file, and not a page to read.', {
        next: `download ${address}`,
      });
    const place = this.#check(address);
    const answer = await steady(() =>
      page.goto(place, { waitUntil: 'domcontentloaded', timeout: LOAD_MS }),
    ).catch((error: unknown) => {
      throw isDownload(error) ? isFile() : error;
    });
    if ((await fileIn(page))?.hasText === false) throw isFile();
    return answer;
  }

  async #inPage<T>(work: (page: Page) => Promise<T>): Promise<T> {
    const page = await newPage(this.#options.context);
    try {
      return await work(page);
    } finally {
      shut(page);
    }
  }
}

const inOneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim().toLowerCase();

/** What a browser calls that. */
const NOWHERE = '';

/** How a page asks for something. */
interface How {
  method: string;
  /** Where it comes from. */
  referrer?: string;
  headers: Record<string, string>;
  body?: string;
  credentials: 'include' | 'omit';
}

const short = (text: string) =>
  text.length > MOST_OF_REMARK ? `${text.slice(0, MOST_OF_REMARK)}…` : text;

/** What someone can say about a form. Not what is in there, because nobody compares that with anything. */
const withoutValues = ({ pairs, fields, buttons, to, isInParts }: Rest): PageForm => ({
  pairs: pairs.map(([name]) => [name, '']),
  ...{ fields, buttons, to, isInParts },
});

/** A form with the page that it is on, as the site has sent that. */
type FormNow = Rest & Fresh;

/** Where a form was sent to, and how it was before that. */
interface Form {
  to: string;
  only: Only | undefined;
  before: FormNow;
}

/** What became of a form that was sent. */
interface Fate {
  /** For one that is learned: it leads back to the page with the form, and that says now what was sent. */
  isKept?: boolean;
  /** For one that was filled in by hand: the page with the form has now what was sent. So it was taken. */
  isTaken?: true;
  /** Nothing shows that, and nothing says no either. */
  leadsOn?: true;
  /** What the page that came says, and the one before did not. */
  remarks?: string[];
  /** The form says what was sent, and it did that before too. */
  isSame?: true;
  /** What was sent stands on the page that came. That can be good, or it says what was not taken. */
  isShown?: true;
  /** It asks for a password, and the page with the form did not. */
  asksPassword?: true;
}

function noForm(page: string, { url }: Fresh, which: string): never {
  const { host, pathname } = new URL(page);
  const at = new URL(url).pathname;
  const moved = at === pathname ? '' : ` It leads to ${at}, so maybe someone has to sign in.`;
  const problem = `${pathname} has no form ${which}, so nothing was sent.${moved}`;
  throw new MatchaError('NOT_FOUND', problem, { next: `open ${host}${pathname}` });
}

/** What came back for something that was sent. */
interface Answered {
  url: string;
  status: number;
  text: string;
  unsure?: string;
  /** It was taken, and the site led on to this page. */
  hasLed?: boolean;
  fate?: Fate;
  /** Nothing was sent, because there is something else in the form of this page. */
  isOther?: boolean;
}

/** With these, not one byte has left. */
const NEVER_LEFT =
  /ERR_(?:NAME_NOT_RESOLVED|CONNECTION_REFUSED|ADDRESS_|UNSAFE_PORT|CERT_|SSL_VERSION|TUNNEL_|PROXY_)/;

/** What a browser says that it wants when someone goes somewhere. Some sites answer with data to others. */
const A_PAGE = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

/** Whoever asks is not known there any more, or never was. So nothing was done. */
const REFUSED = [401, 403, 419];

/** Where a site sends something on to, without what comes along each time. */
function sentOn(next: string, to: string, at: string): string {
  const place = new URL(next);
  if (place.search === new URL(to).search) place.search = new URL(at).search;
  return place.href;
}

/** What was lent is nobody's business, also when it was a part of the address. */
function withoutLent(url: string, { query }: Along): string {
  const isLentThere = query && along({ query, headers: {} }).some(({ leaf }) => isLent(leaf));
  return isLentThere ? url.replace(/[?#].*$/s, '') : url;
}

/** The same address on another host, like with "www." before it, or https. */
const isTwin = (one: URL, other: URL) =>
  one.origin !== other.origin && one.pathname + one.search === other.pathname + other.search;

/** Without the place on the page. Some web apps keep the whole address there, and then it stays. */
export const plainAddress = (address: string) => address.replace(/#(?!!?\/).*$/, '');

/** What a picture links to is itself. */
const isShown = ({ name }: Piece) =>
  !/^(?:img|source|video|image|embed|object)(?![\w-])/.test(name);

const isWhole = ({ missing }: Reading) => Object.keys(missing).length === 0;

/** Only a page of the same kind. Otherwise a "next picture" button would do. */
function nextPage(page: Pieces, kind: PageKind, seen: Set<string>) {
  const plain = (address: string) => new URL(address).pathname.replaceAll(/\d+/g, '');
  const links = page.pieces.filter(
    ({ name, text = '', link }) =>
      link &&
      !seen.has(link) &&
      (/\[rel=[^\]]*\bnext\b/.test(name) || /\.next\b/.test(name) || (text && NEXT.test(text))),
  );
  const isKin = ({ link = '' }) =>
    new URL(link).host === new URL(page.address).host &&
    (plain(link) === plain(page.address) || valuesIn(kind.address, link) !== undefined);
  return { link: links.find(isKin)?.link, isThere: links.length > 0 };
}

/** Does a selector ask what stands in an element, like "[value^=a]"? */
const looksInside = ({ inside }: Wanted): boolean =>
  Object.entries(inside).some(([name, more]) => name.includes('=') || looksInside(more));

/**
 * Whoever asks for the field that begins with "a", and then "ab", can find out all that is in there, without ever
 * seeing it. So what is hidden has to be hidden before anyone asks.
 */
async function swapsFor(
  page: Page,
  html: string,
  hides: (data: Record<string, string>[]) => Promise<unknown>,
) {
  const all = await page.evaluate(readAttributes, html);
  const safe = (await hides(all.map(([name, value]) => ({ [`@${name}`]: value })))) as object[];
  return all.flatMap(([name, value], at) => {
    const [shown] = Object.values(safe[at] ?? {});
    return shown === value ? [] : [{ name, value, shown: String(shown) }];
  });
}
