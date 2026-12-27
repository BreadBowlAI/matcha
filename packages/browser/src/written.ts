import {
  type Header,
  type Leaf,
  mayBeSent,
  methods,
  type Path,
  type Place,
  plainOf,
  type Sending,
  type Sent,
  sentFrom,
  textOf,
  whereIs,
  withBlanksApart,
  withLeaves,
  writeAsking,
} from '@matcha/manifest';
import type { Request } from 'playwright-core';
import { unwrapped } from './session.ts';

/** Headers that a browser sends along with everything, so nobody has to say them. */
const USUAL =
  /^(?:accept|accept-language|cache-control|content-type|if-.*|pragma|priority|purpose|range|upgrade-insecure-requests|device-memory|downlink|dpr|ect|rtt|save-data|viewport-width|x-client-data|:.*)$/;
/** A cookie can be as short as "1" or "en". That another text says the same means nothing. */
const LEAST_LETTERS = 12;
/** Longer than anyone wants to have in a manifest. */
const LONGEST = 10_000;

interface Made {
  request: Request;
  /** The page that made it. */
  from: string;
  /** Without what has to be hidden. */
  url: string;
}
interface Helpers {
  cookies: { name: string; value: string }[];
  /** Takes out of some data what an agent may not see. */
  hide: (data: string) => Promise<string>;
}
type Body = Pick<Sending, 'body' | 'as'>;

const typeOf = (request: Request) => request.headers()['content-type'] ?? '';

/** What a page has sent. Undefined when it is not something that a manifest can say. */
function bodyOf(request: Request): Body | undefined {
  const text = request.postData();
  // The browser says what it is, and keeps for itself what is in it. It can be a file.
  if (!text) return typeOf(request) ? undefined : {};
  return sentFrom(text, typeOf(request));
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

/** What to write in a manifest to do the same as a page did, or why nobody can write that. */
export async function stepFor(
  { request, from, url }: Made,
  places: Place[],
  { cookies, hide }: Helpers,
): Promise<{ step: string } | { why_not: string }> {
  const method = request.method();
  if (![...methods, 'GET'].includes(method)) return no(`It is asked with ${method}`);
  const what = method === 'GET' ? {} : bodyOf(request);
  if (!what) {
    const kind = /multipart/i.test(typeOf(request)) ? 'files, or a form that can have some' : '';
    return no(`It sends ${kind || 'something that is no JSON and no form'}`);
  }
  const cookieOf = (value: string) => cookies.find((one) => unwrapped(one.value) === value)?.name;
  const inBody = (one: Leaf): Sent => {
    const isLong = typeof one === 'string' && one.length >= LEAST_LETTERS;
    const cookie = isLong ? cookieOf(one) : undefined;
    return cookie ? { cookie } : one;
  };
  const type = typeOf(request);
  const isOdd = what.body !== undefined && !what.as && !/^application\/json\b|\bform\b/i.test(type);
  const headers = Object.entries(request.headers())
    .filter(([name]) => mayBeSent(name) && !USUAL.test(name))
    .map(([name, value]): [string, Header] => {
      const cookie = value ? cookieOf(value) : undefined;
      return [name, cookie ? { cookie } : value];
    });
  const said = {
    headers: Object.fromEntries([...headers, ...(isOdd && type ? [['content-type', type]] : [])]),
    ...(what.body !== undefined && { body: withLeaves(what.body, inBody) }),
  };
  let safe: { headers: Record<string, Header>; body?: Sent };
  try {
    safe = JSON.parse(await hide(JSON.stringify(said)));
  } catch {
    return no('Something in what it sends has to be hidden');
  }
  const isHidden = (value: unknown) =>
    typeof value === 'string' && /\[(?:hidden|secret)\b/.test(value);
  if (isHidden(url)) return no('Something in its address is hidden, and only the page has that');
  const hidden = Object.entries({ ...safe.headers, ...namesIn(safe.body) }).filter(([, value]) =>
    isHidden(value),
  );
  if (hidden.length > 0) {
    const all = hidden.slice(0, 3).map(([name, value]) => `${name}: ${String(value)}`);
    return no(`Something in it is hidden, and only the page has that (${all.join(', ')})`);
  }
  const body = safe.body === undefined ? undefined : withBlanksApart(safe.body);
  if (safe.body !== undefined && body === undefined) {
    return no('It sends words in brackets, like {this}, and those would be blanks');
  }
  const { origin } = new URL(from);
  const fields = places.slice(0, 1).map(({ path }): [string, Path] => {
    const name = path.findLast((part) => typeof part === 'string') ?? '';
    return [/^[a-z]\w*$/i.test(name) ? name : 'value', path];
  });
  const asking = {
    address: url.startsWith(`${origin}/`) ? url.slice(origin.length) : url,
    ...{ fields: Object.fromEntries(fields), headers: safe.headers },
  };
  const step =
    method === 'GET'
      ? writeAsking({ do: 'get', ...asking })
      : writeAsking({
          ...{ do: 'send', method: method as Sending['method'], ...asking },
          ...(body !== undefined && { body }),
          ...(what.as && { as: what.as }),
        });
  return step.length > LONGEST ? no(`What it sends is ${step.length} letters long`) : { step };
}

const no = (why: string) => ({ why_not: `${why}. So take the steps on the page instead.` });

/** All values in there, by the way that leads to them. */
const namesIn = (body: Sent | undefined): Record<string, string> =>
  Object.fromEntries(
    ['[hidden', '[secret']
      .flatMap((text) => whereIs(body === undefined ? null : plainOf(body), text))
      .map(({ path, value }) => [textOf(path), value]),
  );
