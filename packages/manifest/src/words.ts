import { plain } from './fields.ts';

/** Small letters, and a new word where a letter follows a number, or a big one a small one. */
function wordsOf(text: string): string[] {
  const apart = text
    .normalize('NFKC')
    .replaceAll(/(\p{Ll})(?=\p{Lu})|(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, '$& ');
  return apart.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

const DAY_MS = 24 * 3600 * 1000;
const UNITS: [name: string, ms: number][] = [
  ['year', 365.25 * DAY_MS],
  ['month', 30.44 * DAY_MS],
  ['week', 7 * DAY_MS],
  ['day', DAY_MS],
  ['hour', 3600 * 1000],
  ['minute', 60 * 1000],
];
const months = (['short', 'long'] as const).map(
  (month) => new Intl.DateTimeFormat('en-US', { month, timeZone: 'UTC' }),
);
const compact = [0, 1, 2].map(
  (maximumFractionDigits) =>
    new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits }),
);
const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
/** A page often cuts a longer text short. */
const LONG = 12;

/** When it is a moment: that, since 1970. */
export function timeOf(text: string): number | undefined {
  if (/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d|$)/.test(text)) return Date.parse(text) || undefined;
  if (!/^1\d{9}(?:\d{3})?$/.test(text)) return undefined;
  return Number(text) * (text.length === 10 ? 1000 : 1);
}

/** Pages say "3 days ago", or "Oct 3, 2026", for what is only a number in the data. */
function saysTime(time: number, now: number): string[] {
  const date = new Date(time);
  const [year, day] = [date.getUTCFullYear(), date.getUTCDate()];
  const named = months.flatMap((one) => {
    const month = one.format(date);
    return [`${month} ${day} ${year}`, `${day} ${month} ${year}`, `${month} ${year}`];
  });
  const ago = UNITS.flatMap(([unit, ms]) => {
    const count = (now - time) / ms;
    if (count < 0.5) return [];
    return [...new Set([Math.floor(count), Math.round(count), Math.ceil(count)])].flatMap((n) => {
      if (n === 1) return [`1 ${unit} ago`, `an ${unit} ago`, `a ${unit} ago`, `last ${unit}`];
      return n > 0 ? [`${n} ${unit}s ago`] : [];
    });
  });
  return [...named, ...ago];
}

/** A value, and the ways in which a page can say it. */
export interface Said {
  text: string;
  /** Two values with the same one say the same, like 1200 and "1,200". */
  key: string;
  ways: string[][];
}

function said(value: string, now: number): Said {
  const text = plain(value);
  const words = wordsOf(text);
  const time = timeOf(text);
  if (time !== undefined) {
    const ways = [words, ...saysTime(time, now).map(wordsOf)];
    return { text, key: `time ${Math.floor(time / 1000)}`, ways };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(text) && text.length < 16) {
    const count = Number(text);
    const isBig = Math.abs(count) >= 1000;
    const more = isBig ? [grouped, ...compact].map((one) => wordsOf(one.format(count))) : [];
    return { text, key: text, ways: [words, ...more] };
  }
  const isCount = /^\d{1,3}(?:[ ,.'’\u202f\u00a0]\d{3})+$/.test(text);
  return {
    text,
    key: isCount ? text.replaceAll(/\D/g, '') : words.join(' '),
    ways: words.length > LONG ? [words, words.slice(0, LONG)] : words.length > 0 ? [words] : [],
  };
}

/** What a page shows, in words, to look things up in. */
export class PageWords {
  /** Where its links lead, and how far into the words that is. */
  readonly links: { at: number; to: string }[] = [];
  readonly now: number;
  readonly url: string | undefined;
  /** Where its title is. What comes before that is menus, and what lies over the page. */
  readonly start: number;
  /** What lies over the page, like the box that a search opens: from which word to which. */
  readonly #boxes: { from: number; to: number }[] = [];
  readonly #words: string[] = [];
  readonly #places = new Map<string, number[]>();
  readonly #found = new Map<string, number[]>();
  readonly #said = new Map<string, Said>();

  /** Reads the lines of a page the way that an agent sees them. `url` is where the page is. */
  constructor(lines: string[], { url, now = Date.now() }: { url?: string; now?: number } = {}) {
    this.now = now;
    this.url = url;
    let start: number | undefined;
    let box: { from: number; to: number; space: number } | undefined;
    for (const line of lines) {
      if (/^\s*#\s/.test(line)) start ??= this.#words.length;
      const space = line.search(/\S/);
      if (box && space <= box.space) box = undefined;
      if (!box && /^\s*(?:alert)?dialog\b/.test(line)) {
        box = { from: this.#words.length, to: 0, space };
        this.#boxes.push(box);
      }
      for (const [at, part] of line
        .replaceAll(/\[e\d+\]|\b(?:link|button|image)(?= ")/g, ' ')
        .split(/ -> (\S+)/)
        .entries()) {
        const to = part.replace(/:$/, '');
        const whole = at % 2 ? (URL.parse(to, url)?.href ?? to) : '';
        if (at % 2) this.links.push({ at: this.#words.length, to: whole });
        else this.#words.push(...wordsOf(part));
      }
      if (box) box.to = this.#words.length;
    }
    this.start = start ?? 0;
    for (const [at, word] of this.#words.entries()) {
      const places = this.#places.get(word);
      if (places) places.push(at);
      else this.#places.set(word, [at]);
    }
  }

  get length(): number {
    return this.#words.length;
  }

  /** How many words there are around this one: in the box that it is in, or on the page itself. */
  sizeAround(at: number): number {
    const box = this.#boxes.find(({ from, to }) => at >= from && at < to);
    return box ? box.to - box.from : this.length - this.start;
  }

  /** The words that it says the most, below its title. */
  most(): string[] {
    const counts = new Map<string, number>();
    for (const word of this.#words.slice(this.start)) {
      if (/^\p{L}{5,}$/u.test(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return [...counts].toSorted(([, a], [, b]) => b - a).map(([word]) => word);
  }

  /** The ways to say a value. The same ones come again and again. */
  said(value: string): Said {
    const known = this.#said.get(value) ?? said(value, this.now);
    this.#said.set(value, known);
    return known;
  }

  #placesOf(way: string[]): number[] {
    const key = way.join(' ');
    const known = this.#found.get(key);
    if (known) return known;
    const starts = this.#places.get(way[0] ?? '') ?? [];
    const found = starts.filter((at) =>
      way.every((word, index) => this.#words[at + index] === word),
    );
    this.#found.set(key, found);
    return found;
  }

  /** The first place from here on where the page says it, and how many words that takes. */
  find({ ways }: Said, from = 0, to = this.length): { at: number; size: number } | undefined {
    let first: { at: number; size: number } | undefined;
    for (const way of ways) {
      const at = this.#placesOf(way).find((one) => one >= from);
      if (at === undefined || at >= to) continue;
      if (!first || at < first.at) first = { at, size: way.length };
    }
    return first;
  }
}
