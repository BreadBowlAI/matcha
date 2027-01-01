import { stepsOf } from './address.ts';
import { type Page, type Piece, type Read, type WayName, wayNames } from './page.ts';

/** One way to find a blank: a place on the page, and the fixed words around the blank there. */
export interface Spot {
  way: WayName;
  place: string;
  read?: Exclude<Read, 'text'> | undefined;
  /** Fixed words before the blank, in the same text. "{2}" is the second part of the page's path. */
  start?: string | undefined;
  /** Fixed words after it. */
  end?: string | undefined;
  /** Whatever comes after `end` may be different each time. */
  open?: true | undefined;
  /** Data says 2618312, where the page says 2,618,312. */
  commas?: true | undefined;
  /**
   * The page where it was learned says it in more than one place, and this is from that one. It is gone when another
   * page has shown which of them are right.
   */
  of?: number | undefined;
}

/** What someone says a blank holds, or the piece they point at. */
export type Told = string | { piece: number };

/** More than this adds nothing but reading time. */
const MOST_SPOTS = 80;

export const tidyText = (text: string) => text.replaceAll(/\s+/g, ' ').trim();

/** People and agents don't care about capitals. Pages do, so what a page says always wins. */
export const isSame = (one: string, other: string) =>
  tidyText(one).toLowerCase() === tidyText(other).toLowerCase();

/** Links are often told in short: "/item/7". */
const linkOf = (page: Page, text: string) =>
  /[/:]/.test(text) && URL.canParse(text, page.address)
    ? plainLink(new URL(text, page.address).href)
    : undefined;

/** Is what the page says what someone told us? */
export function isTold(page: Page, said: string | undefined, told: string): boolean {
  if (said === undefined) return false;
  const link = linkOf(page, told);
  return isSame(said, told) || (link !== undefined && linkOf(page, said) === link);
}

const held = (piece: Piece | undefined, read: Read) => piece?.[read];

/** What a spot says here. Two different answers at one place are no answer. */
export function readSpot(page: Page, spot: Spot, row?: number): string | undefined {
  const here = { ...spot, start: said(page, spot.start), end: said(page, spot.end) };
  let answer: string | undefined;
  for (const at of page.at(spot.way, spot.place, row)) {
    const value = cutOut(held(page.pieces[at], spot.read ?? 'text'), here);
    if (value === undefined) continue;
    if (answer !== undefined && answer !== value) return undefined;
    answer = value;
  }
  return answer;
}

/**
 * A page often says its own name next to a value: "dio: ^5.11.1" on /packages/dio. On the next page
 * that is another name, so those words are remembered as "{2}: ^".
 */
function named(page: Page, words: string): string {
  const steps = stepsOf(page.address);
  const some = steps.filter(Boolean).toSorted((a, b) => b.length - a.length);
  if (some.length === 0) return words;
  const names = some.map((step) => step.replaceAll(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|');
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])(${names})(?![\\p{L}\\p{N}])`, 'gu');
  return words.replaceAll(whole, (step) => `{${steps.indexOf(step) + 1}}`);
}

const said = (page: Page, words: string | undefined) =>
  words?.replaceAll(/\{(\d)\}/g, (all, nth) => stepsOf(page.address)[nth - 1] ?? all);

const COMMAS = /^\d{1,3}(,\d{3})+$/;
const withCommas = (text: string) => text.replaceAll(/\B(?=(\d{3})+$)/g, ',');

function cutOut(text: string | undefined, { start = '', end = '', open, commas }: Spot) {
  if (commas) return /^\d+$/.test(text ?? '') ? withCommas(text ?? '') : undefined;
  if (!text?.startsWith(start)) return undefined;
  const rest = text.slice(start.length);
  const at = open ? rest.indexOf(end) : rest.endsWith(end) ? rest.length - end.length : -1;
  return at > 0 ? rest.slice(0, at).trim() || undefined : undefined;
}

export type Vote = { sure: string; votes: number } | { unsure: string[] } | undefined;

/** Two thirds have to agree. Measured on real pages: always right after two examples. */
export function vote(answers: (string | undefined)[]): Vote {
  const counts = new Map<string, number>();
  for (const answer of answers) {
    if (answer !== undefined) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  }
  const ranked = [...counts].sort(([, a], [, b]) => b - a);
  const [first] = ranked;
  if (!first) return undefined;
  const all = ranked.reduce((sum, [, count]) => sum + count, 0);
  if (first[1] * 3 >= all * 2) return { sure: first[0], votes: first[1] };
  return { unsure: ranked.slice(0, 3).map(([value]) => value) };
}

/**
 * A menu can say what this page says too, and on the next page it still says that. So as long as nobody knows which
 * place is the right one, all of them have to say the same.
 */
export function voteByPlace(page: Page, spots: Spot[]): Vote {
  const places = [...Map.groupBy(spots, ({ of }) => of).values()];
  const votes = places.map((some) => vote(some.map((spot) => readSpot(page, spot))));
  const [first] = votes;
  if (places.length < 2 || !votes.some(Boolean)) return first;
  const said = votes.flatMap((one) => (!one ? [] : 'sure' in one ? [one.sure] : one.unsure));
  const all = [...new Set(said)];
  const isSure = all.length === 1 && votes.every((one) => one !== undefined && 'sure' in one);
  return isSure ? first : { unsure: all.slice(0, 3) };
}

/** Some of them, and as many from each place. */
export function someOf(spots: Spot[], most: number): Spot[] {
  const places = [...Map.groupBy(spots, ({ of }) => of).values()];
  const each = Math.max(1, Math.floor(most / Math.max(1, places.length)));
  return places.flatMap((some) => some.slice(0, each));
}

/** A link in a heading says the same as the heading. That is one place, and not two. */
function placesOf(page: Page, found: Found[]): Map<number, number> {
  const all = new Set(found.map(({ at }) => at));
  const outer = (at: number) => page.chain(at, Infinity).findLast((up) => all.has(up)) ?? at;
  const places = [...new Set([...all].map(outer))];
  return new Map([...all].map((at) => [at, places.indexOf(outer(at))]));
}

/** Everywhere on the page where this value is, as the page writes it. */
export function whereIs(page: Page, told: Told, rows?: number[]): Found[] {
  if (typeof told !== 'string') return pointedAt(page, told.piece);
  const value = tidyText(told);
  if (!value) return [];
  const link = linkOf(page, value);
  const inRow = (at: number) => !rows || rows.some((row) => at >= row && at < page.end(row));
  const silent = silentAbout(page, value);
  const find = (isExact: boolean) =>
    page.pieces.flatMap((piece, at): Found[] => {
      if (!inRow(at)) return [];
      const reads = silent.has(at) ? (['filled'] as const) : (['filled', 'text'] as const);
      const found = reads.flatMap((read) => {
        const text = piece[read] ?? '';
        return positions(text, value, isExact).map((from) => ({
          ...{ at, read, from, value: text.slice(from, from + value.length) },
        }));
      });
      if (!piece.link || !link || plainLink(piece.link) !== link) return found;
      return [...found, { at, read: 'link', from: 0, value: piece.link }];
    });
  const exact = find(true);
  const found = exact.length > 0 ? exact : find(false);
  if (found.length > 0 || !COMMAS.test(value)) return found;
  const plain = value.replaceAll(',', '');
  return page.pieces.flatMap(({ text }, at): Found[] =>
    text === plain && inRow(at) ? [{ at, read: 'text', from: 0, value, commas: true }] : [],
  );
}

export interface Found {
  at: number;
  read: Read;
  /** Where the value starts in the text. */
  from: number;
  value: string;
  commas?: true;
}

/** Everything that one choice says. */
function choiceText(page: Page, at: number): string {
  const around = page.around(at);
  return page.pieces[around]?.choice ? choiceText(page, around) : (page.pieces[at]?.text ?? '');
}

const isChoice = (page: Page, at: number, value: string) =>
  page.pieces[at]?.choice === true && isSame(choiceText(page, at), value);

/** Is this one of the choices here? Then it was not the one that is picked. */
export const isOtherChoice = (page: Page, told: string) =>
  page.pieces.some((_, at) => isChoice(page, at, tidyText(told)));

/**
 * The word "Dark" is there whether it is picked or not. So a choice says nothing about it, and
 * neither does a box around all of them. Only the group knows.
 */
function silentAbout(page: Page, value: string): Set<number> {
  const silent = new Set<number>();
  for (const [at, { choice }] of page.pieces.entries()) {
    if (!choice) continue;
    const { filled = '' } = page.pieces[groupAround(page, at) ?? -1] ?? {};
    if (!isChoice(page, at, value) && positions(filled, value, false).length === 0) continue;
    for (const up of page.chain(at, Infinity)) silent.add(up);
  }
  return silent;
}

const groupAround = (page: Page, at: number) =>
  page.chain(at, Infinity).find((up) => page.pieces[up]?.filled !== undefined);

/** Pointing at a group of choices, or at any of them, means the one that is picked. */
function filledAt(page: Page, at: number): Found[] {
  const piece = page.pieces[at];
  const inside = [...page.pieces.keys()].slice(at, piece?.text ? page.end(at) : at + 1);
  const groups = piece?.choice ? [groupAround(page, at)] : inside;
  const found = groups.flatMap((one = -1): Found[] => {
    const value = page.pieces[one]?.filled;
    return value ? [{ at: one, read: 'filled', from: 0, value }] : [];
  });
  return found.length === 1 ? found : [];
}

function pointedAt(page: Page, at: number): Found[] {
  const piece = page.pieces[at];
  if (piece?.state) return [{ at, read: 'state', from: 0, value: piece.state }];
  const filled = filledAt(page, at);
  if (filled.length > 0) return filled;
  // Pointing at a box around the words is fine too.
  return page.pieces.flatMap((inner, index): Found[] =>
    piece?.text && index >= at && index < page.end(at) && inner.text === piece.text
      ? [{ at: index, read: 'text', from: 0, value: piece.text }]
      : [],
  );
}

const plainLink = (link: string) => link.replace(/\/?(#.*)?$/, '');

/** Whole words only: the 4 in "42 points" is not a 4. But "v1.2" does say 1.2. */
function positions(text: string, value: string, isExact: boolean): number[] {
  const found: number[] = [];
  const [where, what] = isExact ? [text, value] : [text.toLowerCase(), value.toLowerCase()];
  for (let at = where.indexOf(what); at >= 0; at = where.indexOf(what, at + 1)) {
    const goesOn = (one = '', other = '') =>
      [/\p{L}/u, /\p{N}/u].some((kind) => kind.test(one) && kind.test(other));
    const isCut = goesOn(text[at - 1], value[0]) || goesOn(value.at(-1), text[at + value.length]);
    if (!isCut) found.push(at);
  }
  return found.slice(0, 3);
}

/** Every spot that finds this value here, and finds nothing else. */
export function spotsFor(page: Page, found: Found[], row?: number): Spot[] {
  const spots = new Map<string, Spot>();
  // What says only this comes first: a title is more often a heading than a word in a sentence.
  const length = ({ at, read, value }: Found) =>
    (held(page.pieces[at], read)?.length ?? 0) - value.length;
  const places = placesOf(page, found);
  const many = new Set(places.values()).size;
  const isMany = row === undefined && many > 1;
  const most = isMany ? Math.ceil(MOST_SPOTS / many) : MOST_SPOTS;
  const counts = new Map<number | undefined, number>();
  for (const one of found.toSorted((a, b) => length(a) - length(b))) {
    const from = isMany ? { of: places.get(one.at) } : {};
    const count = () => counts.get(from.of) ?? 0;
    if (count() >= most) continue;
    for (const way of wayNames) {
      const place = page.place(way, one.at, row);
      if (place === undefined) continue;
      for (const words of wordsAround(page, one)) {
        const read = one.read !== 'text' && { read: one.read };
        const spot = { way, place, ...read, ...words, ...from };
        // The row itself has one place, whatever way you say it.
        const same = { of: undefined, ...(place === 'row' && { way: 'row' }) };
        const key = JSON.stringify({ ...spot, ...same });
        if (spots.has(key) || readSpot(page, spot, row) !== one.value) continue;
        spots.set(key, spot);
        counts.set(from.of, count() + 1);
      }
    }
  }
  return someOf([...spots.values()], MOST_SPOTS).slice(0, MOST_SPOTS);
}

function wordsAround(page: Page, { at, read, from, value, commas }: Found) {
  if (commas) return [{ commas }];
  const text = held(page.pieces[at], read) ?? '';
  const start = text.slice(0, from);
  const end = text.slice(from + value.length);
  // What follows may change too, like the time in "edited on 3 May, at 10:15". A space alone says
  // too little, so the next word comes along: "4 comment", which "1 comment" has as well.
  const mark = /^(\s+[\p{L}\p{N}]+?(?=s?(?![\p{L}\p{N}]))|[^\p{L}\p{N}]+)/u.exec(end)?.[0];
  type Words = Pick<Spot, 'start' | 'end' | 'open'>;
  const after: Words[] = end
    ? [{ end }, ...(mark ? [{ end: mark, open: true as const }] : [])]
    : [{}];
  const ways = after.map((words): Words => ({ ...(start && { start }), ...words }));
  // Both, because it could be chance. The next lesson shows which one is right.
  return ways.flatMap((way) => {
    const own = {
      ...way,
      ...(way.start && { start: named(page, way.start) }),
      ...(way.end && { end: named(page, way.end) }),
    };
    return own.start === way.start && own.end === way.end ? [way] : [own, way];
  });
}
