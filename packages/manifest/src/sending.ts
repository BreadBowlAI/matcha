import type { Path } from './fields.ts';

/** How a site is told what to do. "get" is for asking only, so it is not one of them. */
export const methods = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type Method = (typeof methods)[number];

/**
 * What only the browser can know, so that no manifest has it and no agent sees it: what a cookie of the
 * site holds, or what a page of the site sends itself, in the same place of the same question.
 */
export type Lent = { cookie: string } | { page: string };
/** Always the same, or lent. */
export type Header = string | Lent;

/**
 * What goes along, as plain data. A number is written the way it was given: many ids have more digits than
 * a number in JavaScript can hold. And some sites want data as a text inside of other data.
 */
export type Sent = Leaf | Sent[] | All | Written;
/**
 * With `rest` it is a form of that page, the way that the page has it, and only what is in `of` is said in
 * another way. So nobody has to know what else is in that form, or look at a key in it.
 */
interface Written {
  written: Way;
  of: Sent;
  rest?: FromPage;
  /** Someone wrote the names, and did not take them from what a page has sent. So each has to be in that form. */
  isSure?: true;
}
type FromPage = Extract<Lent, { page: string }>;
export type Leaf = string | number | boolean | null | Lent | { number: string };
type All = { all: Record<string, Sent> };
export type Way = 'form' | 'json' | 'parts';

/** All that goes along with it. */
export interface Along {
  /** What comes behind the "?", when that is more than a text. */
  query?: Record<string, Sent>;
  headers: Record<string, Header>;
  /**
   * Most sites take JSON. Others want it the way that a form on a page sends it: written as a form, or in
   * parts, like one that can have files in it.
   */
  body?: Sent;
}

/** What both have: a question, and something to change. */
interface Wanted extends Along {
  address: string;
  /** What to read from the answer, and where that is in there. */
  fields: Record<string, Path>;
  /** All of the data, as it came. Only a program can do something with that. */
  isWhole?: true;
}

/**
 * Asks the site for data, without a page. What it reads, the steps after it can use. It changes nothing,
 * so it can be asked again. Some sites want a long question like something that is sent, with POST.
 */
export interface Asking extends Wanted {
  do: 'get';
  method?: 'POST';
}

/** Tells a site to change something, without a page. It is sent once, and never again by itself. */
export interface Sending extends Wanted {
  do: 'send';
  method: Method;
  /** It is a form of the page at `address`, and goes to where that form goes. */
  isOfPage?: true;
}

/** Where something is in what goes along, like ['headers', 'x-key'] or ['body', 'tags', 0]. */
export type Spot = (string | number)[];
/** All that a page has sent with one question. */
export interface Seen {
  headers: Record<string, string>;
  query: Record<string, Sent>;
  body?: Sent | undefined;
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
export const isNumber = (text: string): boolean => NUMBER.test(text);

const isAll = (sent: Sent): sent is All =>
  typeof sent === 'object' && sent !== null && 'all' in sent;
const isWritten = (sent: Sent): sent is Written =>
  typeof sent === 'object' && sent !== null && 'written' in sent;
export const isLent = (sent: Sent | undefined): sent is Lent =>
  typeof sent === 'object' && sent !== null && ('cookie' in sent || 'page' in sent);

/** The same, with something else for each value. */
export function withLeaves(
  sent: Sent,
  put: (leaf: Leaf, spot: Spot) => Sent,
  spot: Spot = [],
): Sent {
  if (Array.isArray(sent)) return sent.map((one, at) => withLeaves(one, put, [...spot, at]));
  if (isWritten(sent)) {
    const of = withLeaves(sent.of, put, spot);
    return sent.rest ? { ...sent, of, rest: put(sent.rest, spot) as FromPage } : { ...sent, of };
  }
  return isAll(sent) ? { all: withEach(sent.all, put, spot) } : put(sent, spot);
}

const withEach = (
  all: Record<string, Sent>,
  put: (leaf: Leaf, spot: Spot) => Sent,
  spot: Spot,
): Record<string, Sent> =>
  Object.fromEntries(
    Object.entries(all).map(([name, one]) => [name, withLeaves(one, put, [...spot, name])]),
  );

/** The same step, with something else for each value that goes along with it. */
export function withAlong<T extends Along>(step: T, put: (leaf: Leaf, spot: Spot) => Sent): T {
  const { query, headers, body } = step;
  return {
    ...step,
    ...(query && { query: withEach(query, put, ['query']) }),
    headers: withEach(headers, put, ['headers']) as Record<string, Header>,
    ...(body !== undefined && { body: withLeaves(body, put, ['body']) }),
  };
}

/** The page that all the rest of a form is from stands where the form itself is. */
export const isRest = (spot: Spot): boolean => spot.length === 1 && spot[0] === 'body';
/** What is said about a form of some page. Undefined when there is no such page. */
export function restOf({ body }: Pick<Along, 'body'>): FormOf | undefined {
  if (body === undefined || !isWritten(body) || !body.rest || !isAll(body.of)) return undefined;
  const { rest, of, isSure } = body;
  return { page: rest.page, fields: of.all, ...(isSure && { isSure }) };
}
export interface FormOf {
  page: string;
  fields: Record<string, Sent>;
  /** Each of these has to be in that form. */
  isSure?: true;
}
/** The whole form, when this is what the page has in it, and that is what someone fills in there. */
export function withForm(
  body: Sent | undefined,
  form: Record<string, Sent>,
  fields: Record<string, Sent>,
  isInParts = false,
): Sent | undefined {
  if (body === undefined || !isWritten(body)) return body;
  return { written: isInParts ? 'parts' : body.written, of: { all: { ...form, ...fields } } };
}
/** The same form of that page, with these in it. */
export function withFields<T extends Along>(step: T, fields: Record<string, Sent>): T {
  const { body } = step;
  if (body === undefined || !isWritten(body)) return step;
  return { ...step, body: { ...body, of: { all: fields } } };
}

/** Every value that goes along with it, and where. */
export function along(step: Along): { leaf: Leaf; spot: Spot }[] {
  const all: { leaf: Leaf; spot: Spot }[] = [];
  withAlong(step, (leaf, spot) => {
    all.push({ leaf, spot });
    return leaf;
  });
  return all;
}

/** The pages that something is lent from. */
export const pagesIn = (step: Along): string[] => [
  ...new Set(along(step).flatMap(({ leaf }) => (isLent(leaf) && 'page' in leaf ? leaf.page : []))),
];

/** What a page has sent in some place. Undefined when there was nothing, or more than one value. */
export function seenAt(seen: Seen, [where, ...way]: Spot): string | undefined {
  if (where === 'headers') return seen.headers[String(way[0]).toLowerCase()];
  let here: Sent | undefined = where === 'query' ? { all: seen.query } : seen.body;
  for (const part of way) {
    while (here !== undefined && isWritten(here)) here = here.of;
    if (here === undefined) return undefined;
    if (Array.isArray(here)) here = typeof part === 'number' ? here[part] : undefined;
    else here = isAll(here) && Object.hasOwn(here.all, part) ? here.all[part] : undefined;
  }
  if (here === undefined || Array.isArray(here) || isAll(here) || isLent(here)) return undefined;
  return textOf(here);
}

/** The ones that have to be a number. */
export const numbersIn = (step: Along): string[] =>
  along(step).flatMap(({ leaf }) =>
    typeof leaf === 'object' && leaf !== null && 'number' in leaf ? leaf.number : [],
  );

/** Every text that goes along with it and can have blanks in it. */
export const textsAlong = (step: Along): string[] =>
  along(step).flatMap(({ leaf }) => {
    if (typeof leaf === 'string') return leaf;
    if (typeof leaf !== 'object' || leaf === null || 'cookie' in leaf) return [];
    return 'page' in leaf ? leaf.page : leaf.number;
  });

/**
 * What a site calls a value that goes along. A change can say where it goes, like { op: 'add', path: '/done',
 * value: true }, and then that is its name. In a form it can be "issue[title]". Undefined for the op and the path
 * themselves, because nobody gave those.
 */
export function calledAt(body: Sent | undefined, spot: Spot): string | undefined {
  const name = String(spot.findLast((part) => typeof part === 'string') ?? '');
  const beside = (part: string) =>
    body === undefined || spot.at(-1) !== name
      ? undefined
      : seenAt({ headers: {}, query: {}, body }, [...spot.slice(0, -1), part]);
  const place = beside('path');
  if (place?.startsWith('/')) {
    if (name === 'value') return place.split('/').findLast((part) => /[^\d-]/.test(part)) ?? name;
    if (/^(?:op|path|from)$/.test(name) && beside('op')) return undefined;
  }
  return /\[([^[\]]+)\]$/.exec(name)?.[1] ?? name;
}

/** The names of what is in the body, without what only the browser knows. */
export function namesSent(body: Sent): string[] {
  const names = along({ headers: {}, body }).flatMap(({ leaf, spot }) =>
    isLent(leaf) || spot.length === 1 ? [] : (calledAt(body, spot) ?? []),
  );
  return [...new Set(names)];
}

/** What each part of a form is called, or of other data. */
export const namesAlong = (body: Sent | undefined): string[] => {
  if (typeof body !== 'object' || body === null) return [];
  if ('written' in body) return namesAlong(body.of);
  return 'all' in body ? Object.keys(body.all) : [];
};

/** The data that it stands for. Nobody has looked up what is lent. */
export function plainOf(sent: Sent): unknown {
  if (Array.isArray(sent)) return sent.map(plainOf);
  if (isWritten(sent)) return plainOf(sent.of);
  if (isAll(sent)) {
    return Object.fromEntries(Object.entries(sent.all).map(([name, one]) => [name, plainOf(one)]));
  }
  if (typeof sent !== 'object' || sent === null) return sent;
  return 'number' in sent ? sent.number : null;
}

const notLent = (sent: Lent): never => {
  throw new Error(`Nobody has looked up ${JSON.stringify(sent)}.`);
};

function jsonOf(sent: Sent): string {
  if (Array.isArray(sent)) return `[${sent.map(jsonOf).join(',')}]`;
  if (typeof sent !== 'object' || sent === null) return JSON.stringify(sent);
  if ('number' in sent) return sent.number;
  if (isLent(sent)) return notLent(sent);
  if (isWritten(sent)) return JSON.stringify(textOf(sent));
  const all = Object.entries(sent.all).map(
    ([name, one]) => `${JSON.stringify(name)}:${jsonOf(one)}`,
  );
  return `{${all.join(',')}}`;
}

/** All that is in a field, when one can be there a few times. A browser ends each line in its own way. */
export const textIn = (all: [string, string][], name: string): string =>
  all.flatMap(([one, text]) => (one === name ? [text.replaceAll(/\r\n?/g, '\n')] : [])).join('\0');

/** A form has names, and only texts for them. One with a list is there a few times. */
export const pairsOf = (all: Record<string, Sent>) =>
  Object.entries(all).flatMap(([name, one]) =>
    (Array.isArray(one) ? one : [one]).map((each): [string, string] => [name, textOf(each)]),
  );

export const formOf = (all: Record<string, Sent>): string =>
  new URLSearchParams(pairsOf(all)).toString();

/** Browsers write every end of a line like this in a form. */
const withEnds = (text: string) => text.replaceAll(/\r\n|\r|\n/g, '\r\n');
const inName = (name: string) =>
  withEnds(name).replaceAll('\r', '%0D').replaceAll('\n', '%0A').replaceAll('"', '%22');

/** The way a form is sent that can have files in it. This one has none. */
function partsOf(all: Record<string, Sent>): { text: string; type: string } {
  const pairs = pairsOf(all);
  let line = '----matcha';
  // Nothing that is sent may look like the end of its part.
  while (pairs.some((pair) => pair.some((one) => one.includes(line)))) line += '-more';
  const parts = pairs.map(
    ([name, text]) =>
      `--${line}\r\nContent-Disposition: form-data; name="${inName(name)}"\r\n\r\n${withEnds(text)}\r\n`,
  );
  return {
    text: `${parts.join('')}--${line}--\r\n`,
    type: `multipart/form-data; boundary=${line}`,
  };
}

/** As it stands in a text: in a form, in an address, or inside of other data. */
function textOf(sent: Sent): string {
  if (isWritten(sent)) {
    if (sent.rest) return notLent(sent.rest);
    return sent.written === 'form' && isAll(sent.of) ? formOf(sent.of.all) : jsonOf(sent.of);
  }
  if (typeof sent !== 'object' || sent === null) return String(sent ?? '');
  if (isLent(sent)) return notLent(sent);
  return 'number' in sent ? sent.number : jsonOf(sent);
}

/** What goes over the line, and what kind of thing that is. */
export function writtenOut(body: Sent | undefined): { text: string; type: string } | undefined {
  if (body === undefined) return undefined;
  if (!isWritten(body)) return { text: jsonOf(body), type: 'application/json' };
  if (body.rest) return notLent(body.rest);
  if (body.written === 'parts' && isAll(body.of)) return partsOf(body.of.all);
  const isForm = body.written === 'form';
  const type = isForm ? 'application/x-www-form-urlencoded;charset=UTF-8' : 'application/json';
  return { text: textOf(body), type };
}

/** The whole address, with what comes behind the "?". */
export function addressOf({ address, query }: Pick<Asking, 'address' | 'query'>): string {
  if (!query) return address;
  const [, before = '', place = ''] = /^([^#]*)(.*)$/s.exec(address) ?? [];
  return `${before}${before.includes('?') ? '&' : '?'}${formOf(query)}${place}`;
}

/** What a page has sent, as what a manifest would say. Undefined when that can't say it. */
export function sentFrom(text: string, type: string): Sent | undefined {
  // Some say that their JSON is a form. Then the browser need not ask another site first if it may.
  if (/\bx-www-form-urlencoded\b/i.test(type) && !/^\s*[[{]/.test(text)) {
    return { written: 'form', of: { all: groupFrom(text) } };
  }
  const [, quoted, bare] =
    /^multipart\/form-data;.*\bboundary=(?:"([^"]+)"|([^\s;]+))/i.exec(type) ?? [];
  const line = quoted ?? bare;
  if (line === undefined) return jsonFrom(text);
  const pairs = pairsFrom(text, line);
  return pairs && { written: 'parts', of: { all: groupOf(pairs) } };
}

const PART =
  /^\r\ncontent-disposition: form-data; name="([^"\r\n]*)"(; filename="")?(?:\r\ncontent-type: [^\r\n]*)?\r\n\r\n(.*)\r\n$/is;

/** What is in each part. Undefined when there is a file in one, or something that no form of a browser has. */
function pairsFrom(text: string, line: string): [string, string][] | undefined {
  const [before, ...parts] = text.split(`--${line}`);
  if (before !== '' || !/^--\s*$/.test(parts.pop() ?? '')) return undefined;
  const pairs: [string, string][] = [];
  for (const part of parts) {
    const [, name, isFile, value = ''] = PART.exec(part) ?? [];
    if (name === undefined || (isFile && value)) return undefined;
    // A place for a file that nobody has picked. It says as much when it is not there.
    if (isFile) continue;
    const called = name.replaceAll(/%0D%0A|%22/gi, (sign) => (sign === '%22' ? '"' : '\n'));
    pairs.push([called, value.replaceAll('\r\n', '\n')]);
  }
  return pairs.length > 0 ? pairs : undefined;
}

/** The names in a form, or behind the "?" of an address. */
export const groupFrom = (text: string): Record<string, Sent> => groupOf(new URLSearchParams(text));

export function groupOf(pairs: Iterable<[string, string]>): Record<string, Sent> {
  const all = new Map<string, Sent[]>();
  for (const [name, value] of pairs) {
    all.set(name, [...(all.get(name) ?? []), unpacked(value)]);
  }
  return Object.fromEntries(
    [...all].map(([name, [first = '', ...others]]) => [
      name,
      others.length > 0 ? [first, ...others] : first,
    ]),
  );
}

function jsonFrom(text: string): Sent | undefined {
  try {
    return JSON.parse(text, asSent) as Sent;
  } catch {
    return undefined;
  }
}

/** Two names at least, or any text with a "=" in it would be a form. */
const FORM = /^[\w.[\]*-]+=[^&=\s]*(?:&[\w.[\]*%-]+=[^&=\s]*)+$/;

/** Data that is a text itself. Only when writing it again gives the same text. */
function unpacked(text: string): Sent {
  const isForm = FORM.test(text);
  if (!isForm && !/^(?:\{.*\}|\[.*\])$/s.test(text)) return text;
  const of = isForm ? { all: groupFrom(text) } : jsonFrom(text);
  if (of === undefined) return text;
  const packed: Sent = { written: isForm ? 'form' : 'json', of };
  const same = (one: string) => (isForm ? decoded(one) : one.replaceAll(/\s/g, ''));
  return same(textOf(packed)) === same(text) ? packed : text;
}

/** Some write a space as "+", and others as "%20". Both mean the same. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    return text;
  }
}

/** Too many digits, so the last ones would be other ones. */
export const isTooLong = (value: number) => Number.isInteger(value) && !Number.isSafeInteger(value);

function asSent(_: string, value: unknown, { source }: { source?: string } = {}): Sent {
  if (typeof value === 'number' && source && isTooLong(value)) return { number: source };
  if (typeof value === 'string') return unpacked(value);
  const isGroup = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isGroup ? { all: value as Record<string, Sent> } : (value as Sent);
}
