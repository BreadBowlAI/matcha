import {
  type Along,
  type Asking,
  along,
  groupFrom,
  isCss,
  type Leaf,
  mayBeSent,
  methods,
  nameInPage,
  type Path,
  type Place,
  pairsOf,
  plainOf,
  type Sending,
  type Sent,
  type Spot,
  sentFrom,
  textIn,
  whereIs,
  withAlong,
  withBlanksApart,
  writeAsking,
} from '@matcha/manifest';
import type { Request } from 'playwright-core';
import { isSameKey, lentBy } from './lending.ts';
import { sentIn } from './sent.ts';
import { unwrapped } from './session.ts';

/** Headers that a browser sends along with everything, so nobody has to say them. */
const USUAL =
  /^(?:accept|accept-language|cache-control|content-type|if-.*|pragma|priority|purpose|range|upgrade-insecure-requests|device-memory|downlink|dpr|ect|rtt|save-data|viewport-width|x-client-data|:.*)$/;
/** Other ones each time, so that whoever runs the site can follow one question through it. */
const TRACES =
  /^(?:traceparent|tracestate|baggage|sentry-trace|newrelic|(?:[\w-]+-)?(?:trace|request|correlation)-id)$/;
/** A cookie can be as short as "1" or "en". That another text says the same means nothing. */
const LEAST_LETTERS = 12;
/** Longer than anyone wants to have in a manifest. */
const LONGEST = 10_000;
/** What GraphQL calls a query changes nothing. Its own rules say so. */
const ONLY_ASKS = /^\s*(?:query\b|\{)(?![\s\S]*\bmutation\b)/;

interface Made {
  request: Request;
  /** The page that made it. */
  from: string;
  /** What the tab showed then. A form is on that page. */
  on: string;
  /** Did the page do it by itself, when it opened? */
  byItself: boolean;
}
interface Helpers {
  cookies: { name: string; value: string }[];
  /** Takes out of some data what an agent may not see. */
  hide: (data: string) => Promise<string>;
  /** The same for an address. */
  quiet: (address: string) => string;
  /** What the pages of this tab have asked by themselves. */
  others: Made[];
  /** All that a browser would have sent for that form if nobody had touched it. Undefined when nobody knows. */
  untouched?: (names: string[]) => Promise<[string, string][] | undefined>;
  /** Then it has to be the form of that page, with something else in it. */
  isForm?: boolean | undefined;
}

const typeOf = (request: Request) => request.headers()['content-type'] ?? '';

/** What a page has sent. Undefined when it is not something that a manifest can say. */
function bodyOf(request: Request): { body?: Sent } | undefined {
  const text = sentIn(request);
  // The browser says what it is, and keeps for itself what is in it. It can be a file.
  if (!text) return typeOf(request) ? undefined : {};
  const body = sentFrom(text, typeOf(request));
  return body === undefined ? undefined : { body };
}

/** Where a text is in what a page has sent. Never in what is hidden there. */
export async function sentPlaces(
  request: Request,
  text: string,
  { hide }: Pick<Helpers, 'hide'>,
): Promise<Place[]> {
  const { body } = bodyOf(request) ?? {};
  if (body === undefined || whereIs(plainOf(body), text).length === 0) return [];
  return whereIs(JSON.parse(await hide(JSON.stringify(plainOf(body)))), text);
}

const isHidden = (one: unknown): boolean =>
  Array.isArray(one)
    ? one.some(isHidden)
    : typeof one === 'string' && /\[(?:hidden|secret)\b/.test(one);

/**
 * What to write in a manifest to do the same as a page did, or why nobody can write that. `kept` is what else was in
 * the form of a page, and went along just like that.
 */
export async function stepFor(
  made: Made,
  places: Place[],
  { cookies, hide, quiet, others, untouched, isForm: isItsForm }: Helpers,
): Promise<{ step: Asking | Sending; kept?: Kept | undefined } | { why_not: string }> {
  const { request, from, byItself } = made;
  const method = request.method();
  if (![...methods, 'GET'].includes(method)) return no(`It is asked with ${method}`);
  const what = method === 'GET' ? {} : bodyOf(request);
  if (!what) {
    const kind = /multipart/i.test(typeOf(request)) ? 'files' : '';
    return no(`It sends ${kind || 'something that is no JSON and no form'}`);
  }
  const url = URL.parse(quiet(request.url()));
  if (!url || isHidden(decoded(url.pathname))) {
    return no('Something in its address is hidden, and only the page has that');
  }
  const query = groupFrom(url.search);
  // Most are easier to read in the address.
  const isPlain = Object.values(query).every((one) =>
    [one].flat().every((each) => typeof each === 'string' && !isHidden(each)),
  );
  const type = typeOf(request);
  const isForm = isWritten(what.body);
  const isOdd =
    what.body !== undefined && !isForm && !/^application\/json(?![\w.+-])|\bform\b/i.test(type);
  const sent = {
    ...(!isPlain && { query }),
    headers: Object.fromEntries([
      ...Object.entries(request.headers()).filter(
        ([name]) => mayBeSent(name) && !USUAL.test(name) && !TRACES.test(name),
      ),
      ...(isOdd && type ? [['content-type', type]] : []),
    ]) as Record<string, string>,
    ...what,
  };
  const cookieOf = (one: Leaf, [where]: Spot) => {
    if (typeof one !== 'string' || !one) return undefined;
    if (where !== 'headers' && one.length < LEAST_LETTERS) return undefined;
    return cookies.find(({ value }) => unwrapped(value) === one)?.name;
  };
  const named = withAlong<Along>(sent, (one, spot) => {
    const cookie = cookieOf(one, spot);
    return cookie ? { cookie } : one;
  });
  let safe: Along;
  try {
    safe = JSON.parse(await hide(JSON.stringify(named)));
  } catch {
    return no('Something in what it sends has to be hidden');
  }
  // What is hidden can still be used, when a page sends it each time that it opens.
  const question = { method, url: new URL(request.url()) };
  const pageWith = (spot: Spot): string | undefined => {
    const value = lentBy(request, question, spot);
    const all = others.flatMap((one) => {
      const lent = value && lentBy(one.request, question, spot);
      const isIt = lent && isSameKey(lent, value, spot) && !isHidden(quiet(one.from));
      return isIt ? [{ ...one, isSame: lent === value }] : [];
    });
    const lender = all.find(({ isSame }) => isSame) ?? all[0];
    return lender && shortOf(quiet(lender.from).replace(/#.*/s, ''), from);
  };
  const isMissing: string[] = [];
  const missingIn: Spot[] = [];
  const filled = withAlong(safe, (one, spot) => {
    if (!isHidden(one)) return one;
    const page = pageWith(spot);
    if (page) return { page };
    isMissing.push(`${spot.slice(1).join('.')}: ${String(one)}`);
    missingIn.push(spot);
    return one;
  });
  // What is hidden in a form stands on its page, and so does all else that nobody has changed there.
  const isInForm =
    isItsForm || (isMissing.length > 0 && missingIn.every(([where]) => where === 'body'));
  const { kept, ...form } = (isInForm && (await asForm(what.body, filled.body, untouched))) || {};
  if ('written' in form) {
    filled.body = { ...form, rest: { page: shortOf(quiet(made.on).replace(/#.*/s, ''), from) } };
  } else if (isItsForm) return no('It is not the form that is on its page');
  else if (isMissing.length > 0) {
    const all = isMissing.slice(0, 3).join(', ');
    return no(`Something in it is hidden, and no page here sends that when it opens (${all})`);
  }
  const apart = withBlanksApart(filled);
  if (!apart) return no('It sends words in brackets, like {this}, and those would be blanks');
  const fields = places.slice(0, 1).map(({ path, value }): [string, Path] => {
    const last = path.findLast((part) => typeof part === 'string') ?? '';
    const name = path.some(isCss) ? nameInPage(path, [value]) : last;
    return [/^[a-z]\w*$/i.test(name) ? name : 'value', path];
  });
  if (!isPlain) url.search = '';
  const asking = {
    ...{ address: shortOf(url.href, from), fields: Object.fromEntries(fields) },
    ...apart,
  };
  const isAsking = method === 'GET' || (method === 'POST' && (byItself || onlyAsks(what.body)));
  const step: Asking | Sending = isAsking
    ? { do: 'get', ...(method === 'POST' && { method }), ...asking }
    : { do: 'send', method: method as Sending['method'], ...asking };
  const { length } = writeAsking(step);
  return length > LONGEST ? no(`What it sends is ${length} letters long`) : { step, kept };
}

type Kept = Record<string, string>;

/**
 * What someone has changed in a form, and all else is as its page has it. What has to be hidden is never a
 * change, because nobody saw it: many sites put another key in there each time. Undefined when something of the
 * form did not go along, and nobody knows why.
 */
async function asForm(
  sent: Sent | undefined,
  safe: Sent | undefined,
  untouched: Helpers['untouched'],
): Promise<(Extract<Sent, { written: unknown }> & { kept: Kept }) | undefined> {
  const [all, seen] = [fieldsOf(sent), fieldsOf(safe)];
  const pairs = all && seen && (await untouched?.(Object.keys(all.fields)));
  if (!pairs) return undefined;
  const own = new Set(pairs.map(([name]) => name));
  if ([...own].some((name) => !(name in all.fields))) return undefined;
  const now = pairsOf(all.fields);
  const isKept = ([name, one]: [string, Sent]) =>
    own.has(name) && (isHidden(one) || textIn(now, name) === textIn(pairs, name));
  const fields = Object.entries(seen.fields);
  const changed = fields.filter((one) => !isKept(one));
  // One that is hidden and not in the form is nothing that anyone can say.
  if (changed.some(([, one]) => isHidden(one))) return undefined;
  const kept = fields.filter((one) => isKept(one) && !isHidden(one[1]));
  return {
    ...{ written: all.way, of: { all: Object.fromEntries(changed) } },
    kept: Object.fromEntries(kept.map(([name]) => [name, textIn(pairs, name)])),
  };
}

function fieldsOf(body: Sent | undefined) {
  if (typeof body !== 'object' || body === null || !('written' in body)) return undefined;
  const { written: way, of } = body;
  return way !== 'json' && typeof of === 'object' && of !== null && 'all' in of
    ? { way, fields: of.all }
    : undefined;
}

const no = (why: string) => ({ why_not: `${why}. So take the steps on the page instead.` });

/** Without the host, when the page is on the same one. */
const shortOf = (address: string, from: string) => {
  const { origin } = new URL(from);
  return address.startsWith(`${origin}/`) ? address.slice(origin.length) : address;
};

const isWritten = (body: Sent | undefined) =>
  typeof body === 'object' && body !== null && 'written' in body;

const onlyAsks = (body: Sent | undefined) =>
  body !== undefined &&
  along({ headers: {}, body }).some(
    ({ leaf, spot }) => String(spot) === 'body,query' && ONLY_ASKS.test(String(leaf)),
  );

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
