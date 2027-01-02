import {
  allAt,
  isCss,
  isGroup,
  isNote,
  namesOf,
  type Path,
  plain,
  short,
  textOf,
  unescaped,
} from './fields.ts';
import { isTooLong, namesSent, type Sent } from './sending.ts';

/** What some sites put around their data, so that other sites can't load it. */
const AROUND = /^\s*(?:\)\]\}'?,?|for\s*\(;;\);|while\s*\(1\);)|^\s*[\w$.]+\((?=[[{])|\);?\s*$/g;

/** Many ids have more digits than a number can hold here, and the last ones would be other ones. */
const inFull = (_: string, value: unknown, { source }: { source?: string } = {}) =>
  typeof value === 'number' && source && isTooLong(value) ? source : value;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text, inFull);
  } catch {
    return undefined;
  }
}

export const isPage = (text: string): boolean => /^\s*</.test(text);

/** Each word once, and no numbers. */
export const lettersIn = (text: string): string[] => [
  ...new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []),
];

/**
 * Older sites answer with a piece of a page, or with code that puts one there. These are the words that people
 * see of it. Undefined for a whole page.
 */
export function wordsInPiece(text: string): string[] | undefined {
  if (/<(?:!doctype|html|body)\b/i.test(text)) return undefined;
  const plain = text
    .replaceAll(/<!\[CDATA\[|\]\]>/g, ' ')
    .replaceAll(/\\u003c/gi, '<')
    .replaceAll(/\\u003e/gi, '>')
    .replaceAll(/\\[nrt]/g, ' ')
    .replaceAll(/\\(["'/])/g, '$1');
  const seen = plain.replaceAll(/<!--.*?-->|<(script|style)\b.*?<\/\1>|<[^>]*>/gis, ' ');
  return lettersIn(seen.replaceAll(/&#?\w+;/g, ' '));
}

/** Reads what a site sent. Undefined when there is no data in it. */
export const dataFrom = (text: string): unknown =>
  parsed(text) ?? (isPage(text) ? dataInPage(text) : parsed(text.replaceAll(AROUND, '')));

const SCRIPT = /<script\b([^>]*)>(.*?)<\/script>/gis;
/** window.__STATE__ = { … }; */
const GIVEN_NAME =
  /^\s*(?:(?:var|let|const)\s+|window\.|window\[['"])?([\w$]+)(?:['"]\])?\s*=\s*(?=[[{])/;
const BRACKETS = /"[^"\\]*(?:\\.[^"\\]*)*"|[[\]{}]/gs;
const IN_ELEMENT = /\s([\w-]+)=(?:"(\{&quot;[^"]*)"|'(\{"[^']*)')/g;

/** Many pages carry their data with them. It has a name there, or says what it is, like Product. */
function dataInPage(html: string): Record<string, unknown> | undefined {
  const all: Record<string, unknown> = {};
  const add = (name: string, data: unknown) => {
    if (typeof data !== 'object' || data === null) return;
    const plainName = name.replaceAll(/[.[\]\s"]+/g, '-');
    let [free, count] = [plainName, 1];
    // The first one is mostly the one that the page is about.
    while (Object.hasOwn(all, free)) free = plainName + ++count;
    all[free] = data;
  };
  for (const [, how = '', code = ''] of html.matchAll(SCRIPT)) {
    const given = GIVEN_NAME.exec(code);
    if (given) add(given[1] ?? '', parsed(firstIn(code.slice(given[0].length))));
    if (!/\btype=["']?application\/(?:ld\+)?json/i.test(how)) continue;
    const data = parsed(code);
    const id = /\b(?:id|data-target)=["']?([^"'\s>]+)/i.exec(how)?.[1];
    if (id) add(id, data);
    else if (!/ld\+json/i.test(how)) add('data', data);
    else for (const one of saidIn(data)) add(String([one['@type']].flat()[0]), one);
  }
  for (const [, name = '', inTwo, inOne] of html.matchAll(IN_ELEMENT)) {
    add(name, parsed(unescaped(inTwo ?? inOne ?? '')));
  }
  return Object.keys(all).length > 0 ? all : undefined;
}

/** Up to where its first bracket closes. More code can come after that. */
function firstIn(code: string): string {
  let depth = 0;
  for (const { 0: sign, index } of code.matchAll(BRACKETS)) {
    if (sign === '{' || sign === '[') depth++;
    else if ((sign === '}' || sign === ']') && --depth === 0) return code.slice(0, index + 1);
  }
  return code;
}

/** What a page tells search engines about itself: one thing, or a few. */
function saidIn(data: unknown): Record<string, unknown>[] {
  const all = isGroup(data) && Array.isArray(data['@graph']) ? data['@graph'] : [data].flat();
  return all.filter(isGroup).filter((one) => '@type' in one);
}

const NO = /^(?:error|fail(?:ed|ure)?)$/i;
/** How far inside a site can say what is wrong, like { data: { commentCreate: { userErrors: […] } } }. */
const DEEP = 2;

/**
 * What a site says that went wrong, in data that came with "200 OK". Undefined when it does not say so.
 * Only the ways that leave no doubt count.
 */
export function refusalIn(data: unknown): string | undefined {
  if (!isGroup(data)) return undefined;
  const { error, ok, success, status } = data;
  const isNo = ok === false || success === false || (typeof status === 'string' && NO.test(status));
  const problem = problemsIn(data) ?? (error || undefined);
  if (problem === undefined && !isNo) return undefined;
  return plain(wordsOf(problem ?? data));
}

function problemsIn(data: Record<string, unknown>, deep = 0): unknown {
  const own = [data.errors, data.userErrors].find(
    (one) => typeof one === 'object' && one !== null && Object.keys(one).length > 0,
  );
  if (own !== undefined || deep === DEEP) return own;
  for (const one of Object.values(data)) {
    const inside = isGroup(one) ? problemsIn(one, deep + 1) : undefined;
    if (inside !== undefined) return inside;
  }
  return undefined;
}

const NUMBERS = ['number', 'iid', 'id'];
/** The page for people comes first. The last ones are often for programs. */
const PLACES = [
  ...['html_url', 'web_url', 'permalink', 'redirect', 'redirect_url', 'redirectUrl'],
  ...['location', 'url', 'href', 'link'],
];
const LONGEST_PLACE = 200;
/** What people call a thing. */
const CALLED = ['title', 'name', 'subject'];
const LONGEST_TEXT = 80;
/** Some apps send all of a thing for one change. So many of its parts are enough to see that it worked. */
const MOST_PARTS = 4;
/** The number and the place, in what `madeIn` gives. All else has the name that the site has for it. */
const MADE = 'answer';

/**
 * What a site says about the thing that it just made or changed: its number and where it is, what it is
 * called, and what is there now for all that was sent. So nobody has to open it to see if it worked, and
 * if it was the right one. Nothing else, because an answer can be long, and have in it what nobody asked for.
 * The texts are whole, because half a secret is not recognised. `inShort` cuts them, after that.
 */
export function madeIn(data: unknown, body: Sent = null): Record<string, string> | undefined {
  if (!isGroup(data)) return undefined;
  const { thing, about } = thingIn(data) ?? { thing: data, about: '' };
  const own = (names: string[]) =>
    names.flatMap((name): [string, string][] => {
      const value = Object.hasOwn(thing, name) ? thing[name] : undefined;
      if (typeof value === 'object' || value === undefined) return [];
      const says = plain(String(value));
      return says ? [[name, says]] : [];
    });
  const sent = namesSent(body).filter((name) => !NUMBERS.includes(name) && name !== MADE);
  const called = own(about ? CALLED : CALLED.filter((name) => sent.includes(name))).slice(0, 1);
  const parts = own(sent.filter((name) => !CALLED.includes(name)));
  const full = parts.length > MOST_PARTS ? parts.filter(([name]) => thing[name]) : parts;
  const all = [...(about ? [[MADE, about]] : []), ...called, ...full.slice(0, MOST_PARTS)];
  return all.length > 0 ? Object.fromEntries(all) : undefined;
}

/** Where a page of this site goes after it has sent something, when that is in the data that came back. */
export function nextIn(data: unknown, from: string): string | undefined {
  if (!isGroup(data)) return undefined;
  for (const name of PLACES) {
    const text = Object.hasOwn(data, name) ? data[name] : undefined;
    if (typeof text !== 'string' || !/^(?:\/|https?:)/.test(text) || !URL.canParse(text, from))
      continue;
    const { href, origin } = new URL(text, from);
    if (origin === new URL(from).origin) return href;
  }
  return undefined;
}

export const inShort = (made: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(made).map(([name, text]) => [
      name,
      name === MADE ? text : short(text, LONGEST_TEXT),
    ]),
  );

/** The thing that it is about, which can be inside of others: { "data": { "note": { "id": 7 } } }. */
function thingIn(data: Record<string, unknown>, name = '', deep = 0): Thing | undefined {
  const about = madeOf(data);
  if (about) return { thing: data, about: [name, about].filter(Boolean).join(' ') };
  // With two things in there, nobody knows which one it is. A list of one is that one.
  const [inside, ...others] = Object.entries(data)
    .map(([name, one]) => [name, Array.isArray(one) && one.length === 1 ? one[0] : one] as const)
    .filter(([, one]) => isGroup(one));
  if (!inside || others.length > 0 || deep > DEEP) return undefined;
  return thingIn(inside[1] as Record<string, unknown>, inside[0], deep + 1);
}
type Thing = { thing: Record<string, unknown>; about: string };

function madeOf(data: Record<string, unknown>): string {
  const number = NUMBERS.find((name) => /^\d{1,20}$/.test(String(data[name])));
  const place = PLACES.map((name) => placeIn(data[name])).find(Boolean);
  return [number && `${number} ${data[number]}`, place].filter(Boolean).join(', ');
}

/** Without what comes after the "?", which is often only for this one time. */
function placeIn(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^(?:https?:\/)?\/[^\s]*$/.test(value)) return undefined;
  const place = value.replace(/[?#].*$/, '');
  return place.length <= LONGEST_PLACE ? place : undefined;
}

/** The part of it that is for people. */
function wordsOf(problem: unknown): string {
  if (Array.isArray(problem)) return problem.slice(0, 3).map(wordsOf).join(', ');
  if (!isGroup(problem)) return String(problem);
  const { message, msg, detail, description, title, reason, code } = problem;
  const words = [message, msg, detail, description, title, reason, code].find(
    (one) => typeof one === 'string' && one !== '',
  );
  return words ? String(words) : JSON.stringify(problem);
}

export interface Place {
  path: Path;
  value: string;
  /** What else is there, next to it. */
  beside: string;
}

/** On a page: one thing in each row, so all else in that row can be taken with it. */
const isInRow = ([row, all, inside, which]: Path) =>
  isCss(row) && all === true && isCss(inside) && which !== true;

/** Finds the places in data where a text is. What says just that comes first. */
export function whereIs(data: unknown, text: string): Place[] {
  const wanted = plain(text).toLowerCase();
  // A page shows 18,843 for what is 18843 in the data.
  const number = /^\d{1,3}(?:[,.' ]\d{3})+$/.test(wanted)
    ? wanted.replaceAll(/\D/g, '')
    : undefined;
  const found = new Map<string, Place & { isExact: boolean }>();
  const walk = (value: unknown, path: Path, around: unknown): void => {
    if (Array.isArray(value)) {
      // One element is that one. And in a row each of them is something else.
      const isWhich = isCss(path.at(-1)) && (value.length === 1 || path.includes(true));
      for (const [at, one] of value.entries()) walk(one, [...path, isWhich ? at : true], value);
    } else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (!isNote(name)) walk(one, [...path, name], value);
      }
    } else if (value !== null && wanted) {
      const says = plain(String(value));
      const isExact = says.toLowerCase() === wanted || says === number;
      if (!isExact && !says.toLowerCase().includes(wanted)) return;
      const way = textOf(path);
      if (found.get(way)?.isExact || (found.has(way) && !isExact)) return;
      const beside = isGroup(around) && !path.some(isCss) ? namesOf(around) : '';
      found.set(way, { path, value: short(says, 80), beside, isExact });
    }
  };
  walk(data, [], undefined);
  return [...found.values()]
    .sort(
      (a, b) =>
        Number(b.isExact) - Number(a.isExact) ||
        Number(isInRow(b.path)) - Number(isInRow(a.path)) ||
        a.path.length - b.path.length,
    )
    .map(({ isExact: _, path, ...place }) => ({ ...place, path: shorter(data, path) }));
}

/** The ways to all that is in there, like "data.comment.id". The first ones, and how many more. */
export function waysIn(data: unknown, most: number): { ways: string[]; more: number } {
  const all = new Set<string>();
  const walk = (value: unknown, path: Path): void => {
    if (Array.isArray(value)) for (const one of value) walk(one, [...path, true]);
    else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) walk(one, [...path, name]);
    } else if (path.length > 0) all.add(textOf(path));
  };
  walk(data, []);
  return { ways: [...all].slice(0, most), more: Math.max(0, all.size - most) };
}

/** So many names around it are enough to know it by. */
const MOST_NAMES = 6;

/**
 * For what is somewhere in a list, but has names around it that nothing else there has. A page that is
 * made of blocks says "..videoInfo.title", and not that it is in the third one: that can change.
 */
export function onlyOnes(data: unknown): (path: Path) => Path | undefined {
  const often = new Map<string, number>();
  /** From the shortest: "title", "videoInfo.title". */
  const tailsOf = (path: Path): Path[] => {
    const tails: Path[] = [];
    for (let at = path.length - 2; at >= Math.max(0, path.length - MOST_NAMES); at--) {
      if (typeof path[at] === 'string') tails.push(path.slice(at));
    }
    return tails;
  };
  /** All that are in one list have the same one. So a tail with a number in it is one of one. */
  const keyOf = (tail: Path) =>
    tail.map((part) => (typeof part === 'number' ? '' : part)).join('\n');
  const walk = (value: unknown, path: Path): void => {
    if (Array.isArray(value)) for (const [at, one] of value.entries()) walk(one, [...path, at]);
    else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) walk(one, [...path, name]);
    } else {
      for (const key of tailsOf(path).map(keyOf)) often.set(key, (often.get(key) ?? 0) + 1);
    }
  };
  walk(data, []);
  return (path) => {
    // A name with a number like that is made up, and there is another one next time.
    if (path.some((part) => isCss(part) || /\d{2}/.test(String(part)))) return undefined;
    // A list of plain words is a list, also when there is only one in it this time.
    if (typeof path.at(-1) === 'number') return undefined;
    // With one name more than it takes, it is still the only one on a page with a little more on it.
    const [short = [], longer = []] = tailsOf(path).filter((tail) => often.get(keyOf(tail)) === 1);
    const numbersIn = (tail: Path) => tail.filter((part) => typeof part === 'number').length;
    const isBetter = longer.length > 0 && numbersIn(longer) === numbersIn(short);
    const [first, ...rest] = isBetter ? longer : short;
    if (typeof first !== 'string') return undefined;
    const only: Path = [{ any: first }, ...rest];
    return allAt(data, only).length === 1 ? only : undefined;
  };
}

const LONG = 4;

/** Leaves out the way to a list deep inside, when a name in it or its own name is enough to find it. */
export function shorter(data: unknown, path: Path): Path {
  if (path.length <= LONG || path.some(isCss)) return path;
  const says = (way: Path) => JSON.stringify(allAt(data, way));
  const inList = path.findLastIndex((_, at) => path[at - 1] === true && at < path.length - 1);
  const ofList = path.lastIndexOf(true) - 1;
  // Which one of a list it is can be another one next time.
  const inOne = path.findLastIndex(
    (_, at) => typeof path[at - 1] === 'number' && at < path.length - 1,
  );
  for (const start of [inList, ofList, inOne]) {
    const [first, ...rest] = path.slice(Math.max(0, start));
    if (start < 1 || typeof first !== 'string') continue;
    const short: Path = [{ any: first }, ...rest];
    if (says(short) === says(path)) return short;
  }
  return path;
}
