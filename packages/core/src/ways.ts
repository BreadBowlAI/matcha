/** A piece of a text. */
export interface Place {
  from: number;
  to: number;
}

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
const CURLED: Record<string, string> = { "'": '‘’', '"': '“”' };
const IN_CODE: Record<string, string> = { '\n': 'n', '\r': 'r', '\t': 't' };

/** What is around a letter can be written as "%5C" and so on, when it ends up in an address. */
const mark = (sign: string, code: string) => `(?:${sign}|%(?:25){0,3}${code})`;
const BACKSLASH = mark('\\\\', '5[cC]');
const [AND, END, NUMBER] = [mark('&', '26'), mark(';', '3[bB]'), mark('#', '23')];

/** The ways to write one letter. Each pattern has only one end, so that none is overlooked. */
interface Letter {
  letter: string;
  /** What it can begin with, to find the first one quickly. */
  first: RegExp;
  /** The ways that begin with "%" or "&", like "%2f" and "&#x2F;". */
  marked: RegExp[];
  /** What comes after a backslash, like "u002F". They all begin with a letter or a digit. */
  codes: RegExp[];
  others: RegExp[];
}

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\-]/g, '\\$&');

const letters = new Map<string, Letter>();
function letterOf(letter: string): Letter {
  const known = letters.get(letter) ?? newLetter(letter);
  letters.set(letter, known);
  return known;
}

/** "/" is also "\/", "\u002F", "%2f" and "&#x2F;". Sites mix these, and do some of them twice. */
function newLetter(letter: string): Letter {
  const hex = (code: number, length = 0) =>
    [...code.toString(16).padStart(length, '0')]
      .map((digit) => (/\d/.test(digit) ? digit : `[${digit}${digit.toUpperCase()}]`))
      .join('');
  const point = letter.codePointAt(0) ?? 0;
  // Of these two, one more round can be a part of the code or of what comes after it.
  const rounds = '%&'.includes(letter) ? ['{0}', '{1}', '{2}', '{3}'] : ['{0,3}'];
  const units = letter.split('').map((unit) => `u${hex(unit.charCodeAt(0), 4)}`);
  const bytes = [...new TextEncoder().encode(letter)].map((byte) => hex(byte, 2));
  const names = [`${NUMBER}0{0,6}${point}`, `${NUMBER}[xX]0{0,6}${hex(point)}`, HTML.get(letter)];
  const css = `0{0,4}${hex(point)}`;
  const all = (ways: (string | false | undefined)[]) =>
    ways.flatMap((way) => (way ? [new RegExp(way, 'y')] : []));
  const more = `${CURLED[letter] ?? ''}${letter === ' ' ? '+' : ''}`;
  return {
    letter,
    first: new RegExp(`[\\\\%&${literally(letter)}${more}]`, 'gu'),
    marked: all([
      ...rounds.map((times) => bytes.map((byte) => `%(?:25)${times}${byte}`).join('')),
      ...names.flatMap((name) =>
        name
          ? rounds.flatMap((times) =>
              ['', END].map((end) => `${AND}(?:amp${END})${times}${name}${end}`),
            )
          : [],
      ),
    ]),
    codes: all([
      units.join(`${BACKSLASH}{1,16}`),
      `u\\{0{0,6}${hex(point)}\\}`,
      IN_CODE[letter],
      // The way of style sheets, and of older code.
      ...(point < 256 ? [`x${hex(point, 2)}`, css, `${css} `, `0{0,2}${point.toString(8)}`] : []),
    ]),
    // In YAML there are two of each quote, and that is what the outline of a page is.
    others: all([more && `[${more}]`, letter === "'" && "''"]),
  };
}

/** The ends of what was read up to now, and where each of those began. Those that began first come first. */
type Ends = Map<number, number>;

/** Where a letter ends that begins here. A page can have millions of places to look at, so this is quick. */
function endsAt(text: string, at: number, one: Letter, isAfterSlash: boolean): number[] {
  const ends: number[] = [];
  const take = (patterns: RegExp[]) => {
    for (const pattern of patterns) {
      pattern.lastIndex = at;
      if (pattern.test(text)) ends.push(pattern.lastIndex);
    }
  };
  const code = text.charCodeAt(at);
  if (code === PERCENT || code === AMPERSAND) take(one.marked);
  if (text.startsWith(one.letter, at)) ends.push(at + one.letter.length);
  if (one.others.length > 0) take(one.others);
  if (isAfterSlash && isWord(text[at] ?? '')) take(one.codes);
  return ends;
}
const [PERCENT, AMPERSAND] = [37, 38];

/**
 * After every backslash that begins here, however each of them is written. Data in data has more and more
 * of them. Only those not `seen` yet.
 */
function slashesFrom(text: string, start: number, seen: Set<number>): number[] {
  const slash = letterOf('\\');
  const found: number[] = [];
  let [at, isAfterSlash] = [start, false];
  for (let next = 0; ; next++) {
    for (const to of endsAt(text, at, slash, isAfterSlash)) {
      if (seen.has(to)) continue;
      seen.add(to);
      found.push(to);
    }
    const after = found[next];
    if (after === undefined) return found;
    [at, isAfterSlash] = [after, true];
  }
}

/** Reads one more letter. Every place in the text counts only once, however many ways lead there. */
function read(text: string, now: Ends, letter: string): Ends {
  const one = letterOf(letter);
  const next: Ends = new Map();
  const seen = new Set<number>();
  for (const [at, from] of now) {
    const add = (to: number) => {
      if (!next.has(to)) next.set(to, from);
    };
    const slashes = slashesFrom(text, at, seen);
    if (letter === '\\') slashes.forEach(add);
    else {
      endsAt(text, at, one, false).forEach(add);
      for (const after of slashes) endsAt(text, after, one, true).forEach(add);
    }
  }
  return next;
}

/** The ends of lines, as many as there are. A page can show many lines as one, with a space between them. */
function readLines(text: string, now: Ends): Ends {
  const all: Ends = new Map();
  for (const one of now) {
    for (let more: Ends = new Map([one]); more.size > 0; ) {
      const found = [
        ...[...more].flatMap(([at, from]) =>
          /\s/.test(text[at] ?? '') ? [[at + 1, from] as const] : [],
        ),
        ...['\n', '\r'].flatMap((letter) => [...read(text, more, letter)]),
      ];
      more = new Map(found.filter(([to]) => !all.has(to)));
      for (const [to, from] of more) all.set(to, from);
    }
  }
  return all;
}

/** In letters. After so many it can be no other secret. */
const LONG = 64;

/**
 * Where something is in a text, in every way that data, addresses and web pages write it. This is no
 * pattern: one with so many ways in it can keep a computer busy for years, and a page could see to that.
 */
export function placesOf(text: string, value: string): Place[] {
  // A long one goes on for as long as nothing ends it.
  const isLong = value.length > LONG && !/[\s"'<>]/.test(value);
  const known = (isLong ? value.slice(0, LONG) : value).replace(/^[\r\n]+|[\r\n]+$/g, '');
  // Many backslashes are read like one, because that is also any number of them.
  const parts = (known.match(PARTS) ?? []).map((part) => (part.startsWith('\\') ? '\\' : part));
  const [first = '', ...others] = parts;
  if (!first) return [];
  let now: Ends = new Map();
  if (isWord(first)) {
    for (let at = text.indexOf(first); at >= 0; at = text.indexOf(first, at + 1)) {
      now.set(at + first.length, at);
    }
  } else {
    const starts = [...text.matchAll(letterOf(first).first)].map(({ index }): [number, number] => [
      index,
      index,
    ]);
    now = read(text, new Map(starts), first);
  }
  for (const part of others) {
    if (now.size === 0) return [];
    if (/[\r\n]/.test(part)) now = readLines(text, now);
    else if (!isWord(part)) now = read(text, now, part);
    else {
      const left = [...now].filter(([at]) => text.startsWith(part, at));
      now = new Map(left.map(([at, from]) => [at + part.length, from]));
    }
  }
  return [...now].map(([to, from]) => {
    REST.lastIndex = to;
    return { from, to: isLong && REST.test(text) ? REST.lastIndex : to };
  });
}
const PARTS = /[A-Za-z0-9]+|[\r\n]+|\\+|./gsu;
const isWord = (part: string) => /^[A-Za-z0-9]/.test(part);
const REST = /[^\s"'<>]*/y;
