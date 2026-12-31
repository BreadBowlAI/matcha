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
  plainOf,
  type Sending,
  type Sent,
  type Spot,
  sentFrom,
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

const isHidden = (one: unknown) => typeof one === 'string' && /\[(?:hidden|secret)\b/.test(one);

/** What to write in a manifest to do the same as a page did, or why nobody can write that. */
export async function stepFor(
  made: Made,
  places: Place[],
  { cookies, hide, quiet, others }: Helpers,
): Promise<{ step: Asking | Sending } | { why_not: string }> {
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
  const filled = withAlong(safe, (one, spot) => {
    if (!isHidden(one)) return one;
    const page = pageWith(spot);
    if (page) return { page };
    isMissing.push(`${spot.slice(1).join('.')}: ${String(one)}`);
    return one;
  });
  if (isMissing.length > 0) {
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
  return length > LONGEST ? no(`What it sends is ${length} letters long`) : { step };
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
