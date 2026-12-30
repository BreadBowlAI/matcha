import { isRolled } from './dice.ts';
import type { Secret } from './ports.ts';

/** Shorter values can't be hidden safely: they would match ordinary words. */
export const SHORTEST_SECRET = 6;

/** A page can use these to write over what a terminal shows, also over what Matcha says itself. */
const CONTROL = /[^\P{Cc}\t\n]/gu;

/** Well-known shapes of keys that nobody has told us about. A small, careful list. */
export const shapes: [label: string, pattern: RegExp][] = [
  ['AWS key id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,})\b/g],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g],
  ['Stripe key', /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ['Google API key', /\bAIza[\w-]{35}/g],
  ['AI provider key', /\bsk-[\w-]{20,}/g],
  ['login token', /\beyJ[\w-]{10,1000}\.eyJ[\w-]{10,8000}\.[\w-]{10,}/g],
  ['one-time code setup', /\botpauth:\/\/[^\s"'<>]+/gi],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*-----|$)/g],
];

export const looksLike = (label: string) =>
  `looks like ${label.startsWith('A') ? 'an' : 'a'} ${label}`;

export interface Hidden<T> {
  value: T;
  /** Names of what was hidden. */
  names: string[];
}

export interface ToHide {
  name: string;
  value: string;
  /** What to show in its place, when that is not its name. */
  shown?: string | undefined;
}

/** Everything in a secret that must never show. Sites write setup keys in small groups. */
export function toHideOf({ name, value, code, passkeys = [] }: Secret): ToHide[] {
  const seed = code?.secret ?? '';
  const groups = seed.match(/.{1,4}/g) ?? [];
  const seeds = [seed, groups.join(' '), groups.join('-')];
  return [value, ...seeds, ...seeds.map((text) => text.toLowerCase())]
    .concat(passkeys.map(({ key }) => key))
    .flatMap((text) => (text ? [{ name, value: text }] : []));
}

const placeholder = /\[secret: ([a-z0-9][a-z0-9-]*)\]/g;

/** The names of the secrets that have to be put in a text, written the way `hide` shows them. */
export const namesIn = (text: string): string[] =>
  [...text.matchAll(placeholder)].map(([, name]) => name ?? '');

/** The way back from `hide`. Only for something that is on its way to the secret's own site. */
export const putIn = (text: string, value: (name: string) => string): string =>
  text.replaceAll(placeholder, (_, name: string) => value(name));

/** Swaps secrets for their names, in any plain data. `more` can hide even more in each text. */
export function hide<T>(
  data: T,
  secrets: ToHide[],
  more = (text: string): string => text,
): Hidden<T> {
  const names = new Set<string>();
  const value = swap(data, secrets, (text, found) => {
    for (const name of found) names.add(name);
    let output = text;
    for (const [label, pattern] of shapes) {
      output = output.replace(pattern, () => {
        names.add(label);
        return `[hidden: ${looksLike(label)}]`;
      });
    }
    return more(output);
  });
  return { value, names: [...names] };
}

/**
 * A text without these, for whoever looks for others in it. A part of a password can look like a key by
 * itself. Whoever takes that for one shows the rest.
 */
export const without = (text: string, secrets: ToHide[]): string =>
  swap(text, secrets, (left) => left, '…');

/** Puts something in the place of these secrets, everywhere. `then` gets each text after that. */
function swap<T>(
  data: T,
  secrets: ToHide[],
  then: (text: string, names: string[]) => string,
  instead?: string,
): T {
  const known = new Map<string, ToHide>();
  for (const secret of secrets) {
    const { value } = secret;
    // The first name wins, so a vault secret keeps its own name.
    if (value.length >= SHORTEST_SECRET && !known.has(value)) known.set(value, secret);
  }
  // Nearly always there is nothing to hide, and looking once is quicker than line by line.
  const everything = textsIn(data).join('\n').replaceAll(CONTROL, '');
  // Longest first, so a secret inside a longer one can't leave the rest showing.
  const signs = [...known.values()]
    .sort((a, b) => b.value.length - a.value.length)
    .flatMap(signsOf)
    .filter((one) => canHold(everything, one));
  const nameOf = new Map<string, string>();
  /** Making one takes longer than using it, and pages have thousands of lines. */
  const patterns = new Map<Sign, RegExp>();
  let size = 0;
  const patternOf = (one: Sign): RegExp => {
    const known = patterns.get(one);
    if (known) return known;
    const pattern = new RegExp(one.way(), 'g');
    // A page can be full of long ones, and all of them together would not fit in memory.
    size += pattern.source.length;
    if (size < MOST_PATTERN) patterns.set(one, pattern);
    return pattern;
  };

  const text = (given: string): string => {
    const input = given.replaceAll(CONTROL, '');
    // Every second part is hidden already, and then nothing else looks at that.
    let parts = [input];
    for (const one of signs) {
      if (!canHold(input, one)) continue;
      const { name, shown = `[secret: ${name}]` } = instead ? { ...one, shown: instead } : one;
      nameOf.set(shown, name);
      // Nearly always it is there as it is, and a pattern for all other ways takes long to make.
      for (const way of [() => one.plain, () => patternOf(one)]) {
        parts = parts.flatMap((part, at) => {
          if (at % 2 === 1 || !canHold(part, one)) return [part];
          return part.split(way()).flatMap((left, index) => (index === 0 ? [left] : [shown, left]));
        });
      }
    }
    // In the order of the text, and not longest first.
    const names = parts.flatMap((part, at) => (at % 2 === 1 ? [nameOf.get(part) ?? part] : []));
    return then(parts.join(''), names);
  };

  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [text(key), walk(item)]),
      );
    }
    return value;
  };

  return walk(data) as T;
}

export function textsIn(data: unknown): string[] {
  if (typeof data === 'string') return [data];
  if (typeof data !== 'object' || data === null) return [];
  return [
    ...(Array.isArray(data) ? [] : Object.keys(data)),
    ...Object.values(data).flatMap(textsIn),
  ];
}

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** In letters. Some of them take a few hundred in a pattern. */
const LONG = 64;
const MOST_PATTERN = 3e6;

interface Sign extends Pick<ToHide, 'name' | 'shown'> {
  plain: string;
  /** The letters that are the same in every way of writing it. */
  signs: string[];
  /** The pattern for every way of writing it. */
  way: () => string;
}

/** Quick to tell, and when it is no, the secret is not there. */
function canHold(text: string, { signs }: Sign): boolean {
  let at = 0;
  return signs.every((sign) => {
    const found = text.indexOf(sign, at);
    at = found + sign.length;
    return found >= 0;
  });
}

/** One list is often used for many texts, one after the other. */
const known = new WeakMap<ToHide, Sign[]>();
function signsOf(secret: ToHide): Sign[] {
  const signs = known.get(secret) ?? newSigns(secret);
  known.set(secret, signs);
  return signs;
}

function newSigns({ name, value, shown }: ToHide): Sign[] {
  const signs = value.split(/[^A-Za-z0-9]+/).filter(Boolean);
  // After so many letters it can be no other, and it goes on for as long as nothing ends it.
  const isLong = value.length > LONG && !/[\s"'<>]/.test(value);
  const way = () => {
    const runs = (isLong ? value.slice(0, LONG) : value).match(RUNS) ?? [];
    return runs.map(waysToWrite).join('') + (isLong ? `[^\\s"'<>]*` : '');
  };
  return [
    { name, shown, plain: value, signs, way },
    ...packed(value).map((one) => ({
      ...{ name, shown, plain: one, signs: [one] },
      way: () => literally(one),
    })),
  ];
}

/**
 * In base64 no letter stays the same. It packs three at a time, so when something comes first, like
 * the user name in "Basic" logins, there are two more ways. Those leave out what the neighbours share.
 */
function packed(value: string): string[] {
  const bytes = new TextEncoder().encode(value);
  const pack = (before: number) =>
    btoa('-'.repeat(before) + String.fromCharCode(...bytes)).replace(/=+$/, '');
  const inside = (before: number) =>
    pack(before).slice(Math.ceil((before * 8) / 6), Math.floor(((before + bytes.length) * 8) / 6));
  const all = [pack(0), ...[0, 1, 2].map(inside)];
  return [...new Set(all.flatMap((one) => [one, one.replaceAll('+', '-').replaceAll('/', '_')]))];
}

/** How a key may come back from an API, for where only fixed texts can be looked for. */
export const writtenAs = (value: string): string[] => [
  ...new Set([value, value.replaceAll('/', '\\/'), encodeURIComponent(value), ...packed(value)]),
];

/** What HTML calls them. */
const HTML = new Map(
  [
    ...['&amp', '<lt', '>gt', '"quot', "'apos", '/sol', '\\bsol', '+plus', '=equals', '-hyphen'],
    ...['_lowbar', '#num', '$dollar', '%percnt', '*ast', '!excl', '?quest', '@commat', ':colon'],
    ...[';semi', ',comma', '.period', '(lpar', ')rpar', '[lsqb', ']rsqb', '{lcub', '}rcub'],
    ...['|verbar', '^Hat', '`grave', ' nbsp'],
  ].map((one) => [one.slice(0, 1), one.slice(1)]),
);
/** What a site that cares about looks makes of them. */
const CURLED: Record<string, string> = { "'": '[‘’]', '"': '[“”]' };
const IN_CODE: Record<string, string> = { '\n': 'n', '\r': 'r', '\t': 't' };

/**
 * One letter each, except for those that can be written as more of the same. Many of these in a row could
 * be read in millions of ways, one letter at a time, and that would keep Matcha busy for hours.
 */
const RUNS = /\\+|'+|[\r\n]+|./gsu;
/** What is around a letter can be written as "%5C" and so on, when it ends up in an address. */
const mark = (sign: string, code: string) => `(?:${sign}|%(?:25){0,3}${code})`;
const SLASH = mark('\\\\', '5[cC]');
/** Data in data in data has more of them each time. */
const MOST_SLASHES = 16;

/** A pattern for one of `RUNS`. */
function waysToWrite(run: string): string {
  const times = run.length;
  if (run.startsWith('\\')) {
    const { codes, html } = waysOf('\\');
    return `(?:${SLASH}(?:${codes.join('|')})?|${html}){${times},${times * (MOST_SLASHES + 1)}}`;
  }
  // A page can show many lines as one, and then a space is all that is left of them.
  if (/^[\r\n]/.test(run)) {
    return `(?:${[...new Set(run)].map((one) => wayOf(one, '')).join('|')}|[^\\S\\r\\n])+?`;
  }
  // In YAML there are two of each, and that is what the outline of a page is.
  if (run.startsWith("'")) {
    return `(?:${wayOf("'")}{${times}}|(?:${SLASH}{0,${MOST_SLASHES}}''){${times}})`;
  }
  return wayOf(run);
}

/**
 * A pattern for one letter, in every way that data, addresses and web pages write it: "/" is also
 * "\/", "\u002F", "%2f" and "&#x2F;". Sites mix these, and do some of them twice.
 */
function wayOf(letter: string, afterCode = ' ?'): string {
  if (/[A-Za-z0-9]/.test(letter)) return letter;
  const { plain, units, codes, html } = waysOf(letter, afterCode);
  const escaped = `${SLASH}{1,${MOST_SLASHES}}`;
  const ways = [
    `${SLASH}{0,${MOST_SLASHES}}(?:${plain})`,
    units.map((unit) => escaped + unit).join(''),
    html,
    `${escaped}(?:${codes.join('|')})`,
    letter === ' ' && '\\+',
    CURLED[letter],
  ];
  return `(?:${ways.filter(Boolean).join('|')})`;
}

/** `codes` are what comes after a backslash. For one letter that can be two of `units`. */
function waysOf(letter: string, afterCode = ' ?') {
  const hex = (code: number, length = 0) =>
    [...code.toString(16).padStart(length, '0')]
      .map((digit) => (/\d/.test(digit) ? digit : `[${digit}${digit.toUpperCase()}]`))
      .join('');
  const point = letter.codePointAt(0) ?? 0;
  const [and, end, number] = [mark('&', '26'), mark(';', '3[bB]'), mark('#', '23')];
  const units = letter.split('').map((unit) => `u${hex(unit.charCodeAt(0), 4)}`);
  const bytes = [...new TextEncoder().encode(letter)].map((byte) => `%(?:25){0,3}${hex(byte, 2)}`);
  const names = [`${number}0{0,6}${point}`, `${number}[xX]0{0,6}${hex(point)}`, HTML.get(letter)];
  const codes = [
    units.length === 1 && units[0],
    `u\\{0{0,6}${hex(point)}\\}`,
    point < 256 && `x${hex(point, 2)}`,
    // The way of style sheets, and of older code.
    point < 256 && `0{0,4}${hex(point)}${afterCode}`,
    point < 256 && `0{0,2}${point.toString(8)}`,
    IN_CODE[letter],
  ].filter((one) => typeof one === 'string');
  return {
    ...{ plain: `${literally(letter)}|${bytes.join('')}`, units, codes },
    html: `${and}(?:amp${end}){0,3}(?:${names.filter(Boolean).join('|')})${end}?`,
  };
}

/** Things called "token", "password" and so on, in data and addresses: what is before, and the value. */
export const tokens = ((): [inData: RegExp, inAddress: RegExp] => {
  // Never "*" here: a page with one very long name could then keep Matcha busy for minutes.
  const part = '[\\w.-]{0,100}';
  // A "next page token" is how you get the rest of a list. It opens nothing else.
  const paging = `(?!${part}(?:page|cursor|continu|sync)${part}token)`;
  const words = 'token|secret|passw|api[_-]?key|session|credential|signature';
  const name = (more = '') => `${paging}${part}(?:${words}${more})${part}`;
  // One that was hidden before this.
  const mask = '(?!\\[(?:secret|hidden)\\b)';
  // What is longer is data, like a picture. And a text of millions would be too much for a pattern.
  const long = '{8,20000}';
  return [
    new RegExp(
      `("${name('|key|authorization')}"\\s{0,20}:\\s{0,20}")${mask}((?:[^"\\\\]|\\\\.)${long})(?=")`,
      'gi',
    ),
    new RegExp(`([?&#]${name()}=)${mask}([^&\\s"']${long})(?![^&\\s"'])`, 'gi'),
  ];
})();

/** `show` says what to put in place of a value in data. In an address that is only its length. */
export function hideTokens(text: string, show = lettersHidden): string {
  const [inData, inAddress] = tokens;
  return text
    .replace(inData, (all, before: string, value: string) => {
      const plain = unescaped(value);
      // Many things are a "key". What it says has to look like one too.
      return SURE.test(before) || isRandom(plain) ? before + show(plain) : all;
    })
    .replace(inAddress, (_, before: string, value: string) => before + lettersHidden(value));
}

const SURE = /token|secret|passw|api[_-]?key|session|credential|signature/i;

/** Data writes "a/b" also as "a\/b". */
function unescaped(text: string): string {
  if (!text.includes('\\')) return text;
  try {
    return JSON.parse(`"${text}"`) as string;
  } catch {
    return text;
  }
}

export const lettersIn = (value: string) => `${value.length} letters`;
const lettersHidden = (value: string) => `[hidden: ${lettersIn(value)}]`;

/** Long, unbroken, and nothing that people would call something. */
export const isRandom = (word: string) =>
  (word.match(/[\w+/=.~-]{16,}/g) ?? []).some((part) => UUID.test(part) || isRolled(part));
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;
/** The way sites show the setup key for one-time codes: in groups of four. */
const GROUPS = /\b(?:(?:[A-Z2-7]{4} ){3,20}[A-Z2-7]{1,4}|(?:[a-z2-7]{4} ){3,20}[a-z2-7]{1,4})\b/g;
/** Short words that sentences put right before or after it. They look like a group too. */
const BESIDE =
  /^(?:(?:this|that|your|code|text|type|copy|with|here|then|keys) )+|(?: (?:into|with|when|from|your|here|then|and|the|app|for|now|in|to|or|on|as|if|is))+$/gi;
/** No key has a space, a quote, a bracket or a comma in it. After these comes an address. */
const WORDS = /(?<= -> |\/baseURI: )(\S+)|[\w!#$%&*+./:=?@\\^~-]+/g;
/** What a sentence puts right before or after a word. */
const isSign = (letter: string | undefined) => letter !== undefined && '.:!?*'.includes(letter);
/** What a form sends: "a=1&b=2&c=3". */
export const FORM = /(?:&[\w.%-]{2,40}=[^&=]*){2}/;
/** How libraries write down a book inside a page. It is all ids, and encyclopedias are full of it. */
const BOOK = /^ctx_ver=Z39\.88/;

/** The way it was before it was put in an address. */
export function decoded(text: string): string {
  try {
    return text.includes('%') ? decodeURIComponent(text) : text;
  } catch {
    return text;
  }
}

/** What is the key in a word: all of it, or what comes after its name, like in "API_KEY=…". */
function keyIn(word: string): string | undefined {
  const start = word.search(/[:=]/) + 1;
  const [name, value] = [word.slice(0, start), word.slice(start)];
  const isName = /^-{0,2}[A-Za-z_][\w.-]*[:=]$/.test(name);
  // Before the "=" can also be the first half of a key.
  if (isName && (!isRandom(name) || /^[A-Z\d_]+=$/.test(name)) && isRandom(value)) return value;
  return isRandom(word) ? word : undefined;
}

function keyInGroups(groups: string, swap: (key: string) => string): string {
  const key = groups.replace(BESIDE, '');
  // Four words of four letters are not one.
  const isMixed = /[A-Za-z]\d|\d[A-Za-z]/.test(key);
  return isMixed && key.split(' ').length > 3 ? groups.replace(key, () => swap(key)) : groups;
}

/** Goes through what looks like a key in a text, each one as a whole, and swaps it. */
export function eachKey(text: string, swap: (key: string) => string): string {
  if (!/[\w+/=.~-]{16}/.test(text) && text.search(GROUPS) < 0) return text;
  const part = (one: string) => (isRandom(decoded(one)) ? swap(one) : one);
  return text
    .replace(GROUPS, (groups) => keyInGroups(groups, swap))
    .replace(WORDS, (word: string, address?: string) => {
      if (word.length < 16) return word;
      // Addresses are full of ids, and an agent needs those to go there.
      if (address || BOOK.test(word)) return word;
      // As words, every part of one counts by itself.
      if (word.includes('://') || FORM.test(word)) return word.replace(/[^/?#&=@:]+/g, part);
      let [from, to] = [0, word.length];
      while (isSign(word[from])) from++;
      while (to > from && isSign(word[to - 1])) to--;
      const key = keyIn(word.slice(from, to));
      if (key === undefined) return word;
      return word.slice(0, to - key.length) + swap(key) + word.slice(to);
    });
}

/** Hides text that looks like a key. `show` says what to put in its place. */
export const hideRandom = (text: string, show = lettersHidden): string => eachKey(text, show);
