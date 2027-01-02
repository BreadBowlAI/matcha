import { isRolled } from './dice.ts';
import type { Secret } from './ports.ts';
import { type Place, placesOf } from './ways.ts';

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

/** Something to hide, and where it is. */
interface Cover extends Place {
  name: string;
  /** What to show there. */
  shown: string;
}

/** Swaps secrets for their names, in any plain data. `more` can hide even more in each text. */
export function hide<T>(
  data: T,
  secrets: ToHide[],
  more = (text: string): string => text,
): Hidden<T> {
  const names = new Set<string>();
  const known = mayHold(textsIn(data).join('\n'), secrets);
  const value = eachText(data, (given) => {
    const text = given.replaceAll(CONTROL, '');
    const found = shapes.flatMap(([name, pattern]) =>
      [...text.matchAll(pattern)].map(
        ({ index, 0: key }): Cover => ({
          ...{ name, shown: `[hidden: ${looksLike(name)}]` },
          ...{ from: index, to: index + key.length },
        }),
      ),
    );
    const covers = joined([...coversIn(text, known), ...found]);
    for (const { name } of covers) names.add(name);
    return more(put(text, covers));
  });
  return { value, names: [...names] };
}

/** A text without these. */
export function without(text: string, secrets: ToHide[]): string {
  const covers = joined(coversIn(text, mayHold(text, secrets)));
  return put(
    text,
    covers.map((cover) => ({ ...cover, shown: ' ' })),
  );
}

/** The names of the secrets that a text has in it. */
export const heldBy = (text: string, secrets: ToHide[]): string[] => [
  ...new Set(coversIn(text, mayHold(text, secrets)).map(({ name }) => name)),
];

/** Those that can be in a text, or their names. The longest first. Once is quicker than line by line. */
export function mayHold(text: string, secrets: ToHide[]): ToHide[] {
  const known = new Map<string, ToHide>();
  for (const secret of secrets) {
    const { value } = secret;
    // The first name wins, so a vault secret keeps its own name.
    if (value.length >= SHORTEST_SECRET && !known.has(value)) known.set(value, secret);
  }
  const input = text.replaceAll(CONTROL, '');
  return [...known.values()]
    .filter(
      (secret) =>
        input.includes(`[secret: ${secret.name}]`) ||
        signsOf(secret).some((sign) => canHold(input, sign)),
    )
    .sort((a, b) => b.value.length - a.value.length);
}

/** Where these secrets are in a text. Some can be inside others, or begin in them. */
export function coversIn(text: string, secrets: ToHide[]): Cover[] {
  const covers = secrets.flatMap((secret) => {
    const { name, shown = `[secret: ${name}]` } = secret;
    return signsOf(secret)
      .filter((sign) => canHold(text, sign))
      .flatMap((sign) => placesWith(text, sign))
      .map((place): Cover => ({ ...place, name, shown }));
  });
  if (covers.length === 0) return [];
  // The name of a secret can have the password of another one in it.
  const names = new Set(secrets.map(({ name }) => name));
  const masks = [...text.matchAll(placeholder)].filter(([, name = '']) => names.has(name));
  return covers.filter(
    ({ from, to }) => !masks.some(({ index, 0: all }) => from >= index && to <= index + all.length),
  );
}

function placesWith(text: string, sign: Sign): Place[] {
  const { plain, isPacked } = sign;
  const places: Place[] = [];
  const read = (from: number, to: number) => {
    const between = text.slice(from, to);
    if (isPacked || !canHold(between, sign)) return;
    const found = placesOf(between, plain);
    places.push(...found.map((one) => ({ from: from + one.from, to: from + one.to })));
  };
  // Nearly always it is there as it is, and all other ways take longer to find.
  let from = 0;
  for (let at = text.indexOf(plain); at >= 0; at = text.indexOf(plain, from)) {
    read(from, at);
    from = at + plain.length;
    places.push({ from: at, to: from });
  }
  read(from, text.length);
  return places;
}

/**
 * One after the other, so that nothing of any of them is left. What is inside another one is hidden
 * with that.
 */
function joined(covers: Cover[]): Cover[] {
  const all: Cover[] = [];
  let last: Cover | undefined;
  for (const cover of covers.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    if (last && cover.to <= last.to) continue;
    if (last && cover.from < last.to && cover.name === last.name) {
      last.to = cover.to;
      continue;
    }
    last = { ...cover, from: Math.max(cover.from, last?.to ?? 0) };
    all.push(last);
  }
  return all;
}

function put(text: string, covers: Cover[]): string {
  let from = 0;
  const parts = covers.map((cover) => {
    const before = text.slice(from, cover.from);
    from = cover.to;
    return before + cover.shown;
  });
  return parts.join('') + text.slice(from);
}

function eachText<T>(data: T, swap: (text: string) => string): T {
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return swap(value);
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [swap(key), walk(item)]),
      );
    }
    return value;
  };
  return walk(data) as T;
}

/** All texts in there, also the names of fields. */
export function textsIn(data: unknown): string[] {
  if (typeof data === 'string') return [data];
  if (typeof data !== 'object' || data === null) return [];
  return [
    ...(Array.isArray(data) ? [] : Object.keys(data)),
    ...Object.values(data).flatMap(textsIn),
  ];
}

interface Sign {
  plain: string;
  /** The letters that are the same in every way of writing it. */
  signs: string[];
  /** In base64, and nobody writes that in another way. */
  isPacked: boolean;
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

const newSigns = ({ value }: ToHide): Sign[] => [
  { plain: value, signs: value.split(/[^A-Za-z0-9]+/).filter(Boolean), isPacked: false },
  ...packed(value).map((one) => ({ plain: one, signs: [one], isPacked: true })),
];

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
  const ways = all.flatMap((one) => [one, one.replaceAll('+', '-').replaceAll('/', '_')]);
  // Of a single letter nothing is left in some of them, and nothing is everywhere.
  return [...new Set(ways)].filter((one) => one !== '');
}

/** How a key may come back from an API, for where only fixed texts can be looked for. */
export const writtenAs = (value: string): string[] => [
  ...new Set([value, value.replaceAll('/', '\\/'), encodeURIComponent(value), ...packed(value)]),
];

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
  // A pattern that counts to 16 itself gives up on a word of millions of letters.
  (word.match(/[\w+/=.~-]+/g) ?? []).some(
    (part) => part.length >= 16 && (UUID.test(part) || isRolled(part)),
  );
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
