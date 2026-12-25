import { MatchaError } from '@matcha/protocol';
import type { Runner, Secret } from './ports.ts';

/** Shorter values can't be hidden safely: they would match ordinary words. */
export const SHORTEST_SECRET = 6;

/** A page can use these to write over what a terminal shows, also over what Matcha says itself. */
const CONTROL = /[^\P{Cc}\t\n]/gu;

/** Well-known shapes of keys that nobody has told us about. A small, careful list. */
const shapes: [label: string, pattern: RegExp][] = [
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

export interface Hidden<T> {
  value: T;
  /** Names of what was hidden. */
  names: string[];
}

export interface ToHide {
  name: string;
  value: string;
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

/** Swaps secrets for their names, in any plain data. */
export function hide<T>(data: T, secrets: ToHide[]): Hidden<T> {
  const names = new Set<string>();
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
    .filter(({ sign }) => everything.includes(sign));
  /** Making one takes longer than using it, and pages have thousands of lines. */
  const patterns = new Map<string, RegExp>();

  const text = (given: string): string => {
    const input = given.replaceAll(CONTROL, '');
    let output = input;
    const found = [...signs.entries()].filter(([, { sign }]) => input.includes(sign));
    if (found.length > 0) {
      const key = found.map(([at]) => at).join();
      const any =
        patterns.get(key) ?? new RegExp(found.map(([, { way }]) => `(${way()})`).join('|'), 'g');
      patterns.set(key, any);
      output = output.replace(any, (_, ...ways: unknown[]) => {
        const [, { name = 'secret' } = {}] =
          found[ways.findIndex((way) => way !== undefined)] ?? [];
        names.add(name);
        return `[secret: ${name}]`;
      });
    }
    for (const [label, pattern] of shapes) {
      output = output.replace(pattern, () => {
        names.add(label);
        return `[hidden: looks like a ${label}]`;
      });
    }
    return output;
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

  return { value: walk(data) as T, names: [...names] };
}

function textsIn(data: unknown): string[] {
  if (typeof data === 'string') return [data];
  if (typeof data !== 'object' || data === null) return [];
  return [
    ...(Array.isArray(data) ? [] : Object.keys(data)),
    ...Object.values(data).flatMap(textsIn),
  ];
}

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Sign {
  name: string;
  /** Quick to look for. Without it, the secret is not there. */
  sign: string;
  /** The pattern to look for when it is. */
  way: () => string;
}

function signsOf({ name, value }: ToHide): Sign[] {
  // The longest part that is the same in every way of writing it.
  const parts = value.split(/[^A-Za-z0-9]+/);
  const sign = parts.reduce((best, part) => (part.length > best.length ? part : best), '');
  return [
    { name, sign, way: () => [...value].map(waysToWrite).join('') },
    ...packed(value).map((one) => ({ name, sign: one, way: () => literally(one) })),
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
 * A pattern for one letter, in every way that data, addresses and web pages write it: "/" is also
 * "\/", "\u002F", "%2f" and "&#x2F;". Sites mix these, and do some of them twice.
 */
function waysToWrite(letter: string): string {
  if (/[A-Za-z0-9]/.test(letter)) return letter;
  const hex = (code: number, length = 0) =>
    [...code.toString(16).padStart(length, '0')]
      .map((digit) => (/\d/.test(digit) ? digit : `[${digit}${digit.toUpperCase()}]`))
      .join('');
  const point = letter.codePointAt(0) ?? 0;
  // What is around a letter can be written as "%5C" and so on, when it ends up in an address.
  const mark = (sign: string, code: string) => `(?:${sign}|%(?:25){0,3}${code})`;
  const [slash, and, end] = [mark('\\\\', '5[cC]'), mark('&', '26'), mark(';', '3[bB]')];
  const escaped = `${slash}{1,16}`;
  const units = letter.split('').map((unit) => `${escaped}u${hex(unit.charCodeAt(0), 4)}`);
  const bytes = [...new TextEncoder().encode(letter)].map((byte) => `%(?:25){0,3}${hex(byte, 2)}`);
  const number = mark('#', '23');
  const html = [`${number}0{0,6}${point}`, `${number}[xX]0{0,6}${hex(point)}`, HTML.get(letter)];
  const ways = [
    `${slash}{0,16}(?:${literally(letter)}|${bytes.join('')})`,
    units.join(''),
    `${and}(?:amp${end}){0,3}(?:${html.filter(Boolean).join('|')})${end}?`,
    `${escaped}u\\{0{0,6}${hex(point)}\\}`,
    point < 256 && `${escaped}x${hex(point, 2)}`,
    // The way of style sheets, and of older code.
    point < 256 && `${escaped}0{0,4}${hex(point)} ?`,
    point < 256 && `${escaped}0{0,2}${point.toString(8)}`,
    letter === ' ' && '\\+',
    CURLED[letter],
    IN_CODE[letter] && escaped + IN_CODE[letter],
  ];
  return `(?:${ways.filter(Boolean).join('|')})`;
}

/** Hides the values of things called "token", "password" and so on, in data and addresses. */
export function hideTokens(text: string): string {
  // Never "*" here: a page with one very long name could then keep Matcha busy for minutes.
  const part = '[\\w.-]{0,100}';
  // A "next page token" is how you get the rest of a list. It opens nothing else.
  const paging = `(?!${part}(?:page|cursor|continu|sync)${part}token)`;
  const words = 'token|secret|passw|api_?key|session|credential|signature';
  const name = `${paging}${part}(?:${words})${part}`;
  const swap = (_: string, before: string, value: string) => before + lettersHidden(value);
  return text
    .replace(new RegExp(`("${name}"\\s{0,20}:\\s{0,20}")((?:[^"\\\\]|\\\\.){8,})(?=")`, 'gi'), swap)
    .replace(new RegExp(`([?&#]${name}=)([^&\\s"']{8,})`, 'gi'), swap);
}

const lettersHidden = (value: string) => `[hidden: ${value.length} letters]`;

/**
 * Hides text that looks like a key: long, unbroken, with both letters and numbers. Or in groups
 * of four, the way sites show the setup key for one-time codes.
 */
export function hideRandom(text: string): string {
  const swap = (word: string) =>
    /[A-Za-z]/.test(word) && /\d/.test(word) ? lettersHidden(word) : word;
  return text
    .replace(/\b(?:[A-Za-z2-7]{4}[ -]){3,}[A-Za-z2-7]{1,4}\b/g, swap)
    .replace(/[A-Za-z0-9+/_=-]{16,}/g, swap);
}

/** Wraps a runner so nothing leaves it with a secret inside. This is the only door out. */
export function sealed(runner: Runner, toHide: () => Promise<ToHide[]>): Runner {
  const seal = async <T>(work: () => Promise<T>): Promise<Hidden<T>> => {
    try {
      const result = await work();
      // After `stop`, for example. By then an only-me vault can be locked.
      if (result === undefined) return { value: result, names: [] };
      return hide(result, await toHide());
    } catch (error) {
      const known = error instanceof MatchaError;
      const message = error instanceof Error ? error.message : String(error);
      // If the vault can't be read, we can't hide anything, so say nothing about the cause.
      const list = await toHide().catch((problem) => {
        if (problem instanceof MatchaError && problem.code === 'LOCKED') throw problem;
        throw new MatchaError('INTERNAL', 'The vault could not be read.');
      });
      const safe = hide({ message, next: known ? error.next : undefined }, list).value;
      throw new MatchaError(known ? error.code : 'INTERNAL', safe.message, { next: safe.next });
    }
  };
  const door = async <T>(work: () => Promise<T>) => (await seal(work)).value;
  /** Also tells the agent which secrets were hidden. */
  const named = async <T extends { hidden: string[] }>(work: () => Promise<T>): Promise<T> => {
    const { value, names } = await seal(work);
    return { ...value, hidden: names };
  };

  return {
    tabs: () => door(() => runner.tabs()),
    open: (url) => named(() => runner.open(url)),
    go: (tab, url) => named(() => runner.go(tab, url)),
    back: (tab) => named(() => runner.back(tab)),
    close: (tab) => door(() => runner.close(tab)),
    look: (tab) => named(() => runner.look(tab)),
    wait: (tab, text, ms) => door(() => runner.wait(tab, text, ms)),
    act: (tab, action, more) => named(() => runner.act(tab, action, more)),
    glance: (...args) => door(() => runner.glance(...args)),
    find: (...args) => door(() => runner.find(...args)),
    fill: (...args) => named(() => runner.fill(...args)),
    signIn: (secret, tab) => named(() => runner.signIn(secret, tab)),
    save: (tab, ref, as) => door(() => runner.save(tab, ref, as)),
    request: (wanted) => door(() => runner.request(wanted)),
    sites: () => door(() => runner.sites()),
    html: (tab, ref) => door(() => runner.html(tab, ref)),
    requests: (tab) => door(() => runner.requests(tab)),
    body: (tab, request) => door(() => runner.body(tab, request)),
    read: (visit) => door(() => runner.read(visit)),
    teach: (...args) => door(() => runner.teach(...args)),
    findAgain: (...args) => door(() => runner.findAgain(...args)),
    watch: (...args) => door(() => runner.watch(...args)),
    perform: (...args) => door(() => runner.perform(...args)),
    // The one exit that shows everything. Only a person who gave their code gets here.
    picture: (tab) => runner.picture(tab),
    hand: (tab, input) => door(() => runner.hand(tab, input)),
    stop: () => door(() => runner.stop()),
    gone: runner.gone,
  };
}
