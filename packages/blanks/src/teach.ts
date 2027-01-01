import { fillIn, formOf, joinForm, namesIn, valuesIn } from './address.ts';
import {
  columnOf,
  findRows,
  holds,
  joinColumns,
  learnList,
  type Row,
  type RowName,
} from './lists.ts';
import type { Move } from './moves.ts';
import type { Page } from './page.ts';
import { type Blank, type Example, kindFor, type PageKind, type SiteMap } from './site-map.ts';
import {
  isOtherChoice,
  isSame,
  isTold,
  readSpot,
  type Spot,
  someOf,
  spotsFor,
  type Told,
  type Vote,
  voteByPlace,
  whereIs,
} from './spots.ts';

/** Once a blank is sure, a few good ways to find it are enough. */
const ENOUGH_SPOTS = 24;
const MOST_EXAMPLES = 3;

export interface Reading {
  values: Record<string, string>;
  /** Lists, when any of the blanks repeats. */
  rows: Row[];
  /** What could not be read, with the guesses if there are any. */
  missing: Record<string, string[]>;
  /** These repeat, but not in the same list as the first ones. */
  apart: string[];
}

/** Reads blanks off a page. It says so when it isn't sure. */
export function readBlanks(page: Page, blanks: Record<string, Blank>, names: string[]): Reading {
  const reading: Reading = { values: {}, rows: [], missing: {}, apart: [] };
  const lists: [name: string, blank: Blank][] = [];
  for (const name of names) {
    const blank = Object.hasOwn(blanks, name) ? blanks[name] : undefined;
    if (!blank) reading.missing[name] = [];
    else if (blank.rows) lists.push([name, blank]);
    else {
      const answer = readOne(page, blank);
      if (answer && 'sure' in answer) reading.values[name] = answer.sure;
      else reading.missing[name] = answer?.unsure ?? [];
    }
  }
  const columns = lists.map(([name, blank]) => columnOf(page, name, blank));
  const [main] = columns;
  if (!main) return reading;
  const { rows, apart } = joinColumns(page, main, columns);
  reading.rows = rows;
  reading.apart = apart;
  for (const { name, cells } of columns) if (cells.size === 0) reading.missing[name] = [];
  return reading;
}

const readOne = (page: Page, { spots }: Blank): Vote => voteByPlace(page, spots);

export interface Lesson {
  kind: PageKind;
  learned: string[];
  /** These values are nowhere on the page. */
  absent: string[];
  /** Several things here are "on". Pointing at one helps. */
  vague: string[];
  /** These are lists, and one value does not show where the next one is. */
  few: string[];
  /** These are choices, but another one is picked. */
  unpicked: string[];
}

/** Learns where blanks are, from what someone says is true on this page. */
export function teach(
  kind: PageKind,
  page: Page,
  told: Record<string, Told[]>,
  today: string,
): Lesson {
  const inAddress = valuesIn(kind.address, page.address) ?? {};
  const lesson: Lesson = { kind, learned: [], absent: [], vague: [], few: [], unpicked: [] };
  const blanks = { ...kind.blanks };
  const seen: Example['values'] = {};
  const before = kind.examples.find(({ address }) => address === pathOf(page))?.values ?? {};

  for (const [name, values] of Object.entries(told)) {
    const [value] = values;
    if (value === undefined) continue;
    const old = blanks[name];
    if (value === 'on' || value === 'off') {
      const same = page.pieces.flatMap(({ state }, at) => (state === value ? [at] : []));
      if (same.length > 1) {
        lesson.vague.push(name);
        continue;
      }
      if (same[0] !== undefined) values[0] = { piece: same[0] };
    }
    const texts = values.flatMap((one) =>
      typeof one === 'string' ? [one] : (whereIs(page, one)[0]?.value ?? []),
    );
    const kept = old && agreeing(old, page, texts);
    if (old?.rows && values.length === 1 && !kept) {
      lesson.few.push(name);
      continue;
    }
    const isList = values.length > 1 || kept?.rows !== undefined;
    const now: Learned | undefined =
      isList && kept
        ? { spots: kept.spots }
        : isList
          ? learnList(page, texts)
          : learnOne(page, values[0] ?? value);
    if (!now) {
      if (Object.hasOwn(inAddress, name)) lesson.learned.push(name);
      else if (texts.some((text) => isOtherChoice(page, text))) lesson.unpicked.push(name);
      else lesson.absent.push(name);
      continue;
    }
    const others = kind.examples.flatMap(({ values }) => values[name] ?? []);
    blanks[name] = {
      spots: kept ? decided(kept.spots, others, texts) : now.spots,
      lessons: kept ? kept.lessons + (before[name] ? 0 : 1) : 1,
      on: today,
      ...(isList && { rows: kept?.rows ?? now.rows }),
      ...(old?.moves && { moves: old.moves }),
    };
    seen[name] = now.value === undefined ? texts : [now.value];
    lesson.learned.push(name);
  }
  if (Object.keys(seen).length === 0) return lesson;
  const examples = withExample(kind.examples, { address: pathOf(page), values: seen });
  return { ...lesson, kind: { ...kind, blanks, examples } };
}

/** Teaches the kind of page this is. A page built like one that is known is the same kind. */
export function teachIn(map: SiteMap, page: Page, told: Record<string, Told[]>, today: string) {
  const texts = Object.entries(told).flatMap(([name, [first, ...others]]) => {
    const value = typeof first === 'object' ? whereIs(page, first)[0]?.value : first;
    return value !== undefined && others.length === 0 ? [[name, value] as const] : [];
  });
  const { kind, old } = kindFor(map, page.address, Object.fromEntries(texts));
  const like = old || map.pages.includes(kind) ? undefined : alike(map, page, texts);
  if (!like) return { ...teach(kind, page, told, today), old };
  const { address, ...rest } = like;
  return { ...teach({ ...rest, address: joined(like, page) }, page, told, today), old: address };
}

const joined = ({ address }: PageKind, page: Page) => joinForm(address, page.address) ?? address;

const alike = (map: SiteMap, page: Page, texts: (readonly [string, string])[]) =>
  map.pages.find(({ address, blanks }) => {
    const known = texts.filter(([name]) => Object.hasOwn(blanks, name));
    return (
      joinForm(address, page.address) !== undefined &&
      known.length > 0 &&
      known.every(([name, value]) => agreeing(blanks[name] as Blank, page, [value]))
    );
  });

export type Data = NonNullable<PageKind['data']>;

/**
 * Looks for what was just taught in the data the page got. The address of that data must follow
 * from the address of the page, or nobody could ask for it next time.
 */
export function teachData(
  kind: PageKind,
  page: Page,
  told: Record<string, string[]>,
  today: string,
  reply: Page,
): Data | undefined {
  const values = valuesIn(kind.address, page.address) ?? {};
  const address = formOf(reply.address, values);
  const inForm = valuesIn(address, reply.address) ?? {};
  const isKnown = namesIn(address).every((name) => inForm[name] === values[name]);
  if (!isKnown || fillIn(address, values) === undefined) return undefined;
  const { host } = new URL(reply.address);
  const isOther = host !== new URL(page.address).host;
  const before = kind.data?.address === address ? kind.data.blanks : {};
  const names = Object.keys(told).filter((name) => Object.hasOwn(kind.blanks, name));
  const wanted = Object.fromEntries(names.map((name) => [name, told[name] ?? []]));
  const start = { address, finished: false, blanks: before, examples: [] };
  const { kind: taught, learned } = teach(start, reply, wanted, today);
  const blanks = Object.fromEntries(
    Object.entries(taught.blanks).map(([name, { moves: _, ...blank }]) => [name, blank]),
  );
  const isFound = learned.some((name) => Object.hasOwn(blanks, name));
  return isFound ? { ...(isOther && { host }), address, blanks } : undefined;
}

/** One page can fool anyone. A list shows its pattern on one page already. */
export const isConfirmed = (blank: Blank | undefined) =>
  blank !== undefined && (blank.lessons > 1 || blank.rows !== undefined);

/**
 * It is about what someone filled in or picked, and not about what the page says. The page as the
 * site sends it doesn't know that: every field in there still has the value it starts with.
 */
export const isFilledIn = ({ spots }: Blank) =>
  spots.filter(({ read }) => read === 'filled' || read === 'state').length * 2 > spots.length;

/** What still works of what was known. Nothing, when this page shows that it was wrong. */
function agreeing(blank: Blank, page: Page, values: string[]): Blank | undefined {
  if (values.length === 0) return undefined;
  if (blank.rows) {
    const rows = findRows(page, blank.rows);
    const spots = blank.spots.filter((spot) =>
      holds(
        page,
        rows.map((row) => readSpot(page, spot, row)),
        values,
      ),
    );
    return spots.length > 0 ? { ...blank, spots } : undefined;
  }
  if (values.length > 1) return undefined;
  const spots = blank.spots.filter((spot) => isTold(page, readSpot(page, spot), values[0] ?? ''));
  return spots.length > 0 ? { ...blank, spots } : undefined;
}

/** When it was something else on the page before, a place that is right for both is right. */
function decided(spots: Spot[], before: string[], now: string[]): Spot[] {
  const isOther = before.some((one) => !now.some((text) => isSame(one, text)));
  const all = isOther ? spots.map(({ of: _, ...spot }) => spot) : spots;
  return someOf(all, ENOUGH_SPOTS);
}

interface Learned {
  spots: Spot[];
  rows?: RowName[];
  value?: string;
}

function learnOne(page: Page, told: Told): Learned | undefined {
  const found = whereIs(page, told);
  const spots = spotsFor(page, found);
  const [first] = found;
  return first && spots.length > 0 ? { spots, value: first.value } : undefined;
}

const pathOf = ({ address }: Page) => {
  const { pathname, search } = new URL(address);
  return pathname + search;
};

function withExample(examples: Example[], { address, values }: Example): Example[] {
  const old = examples.find((one) => one.address === address);
  const others = examples.filter((one) => one.address !== address);
  return [{ address, values: { ...old?.values, ...values } }, ...others].slice(0, MOST_EXAMPLES);
}

/**
 * Finds blanks again after a new design: known answers, looked up on the pages where they were
 * true. One page could fool it, so two have to agree.
 */
export function findAgain(
  kind: PageKind,
  names: string[],
  pages: { page: Page; example: Example }[],
  today: string,
): PageKind | undefined {
  const blanks = { ...kind.blanks };
  let isFound = false;
  for (const name of names) {
    const old = blanks[name];
    const lessons = pages.filter(({ example }) => example.values[name]);
    if (!old || lessons.length < 2) continue;
    let now: Blank | undefined;
    for (const { page, example } of lessons) {
      const values = example.values[name] ?? [];
      if (now) now = agreeing(now, page, values);
      else {
        const found: Learned | undefined =
          values.length > 1 ? learnList(page, values) : learnOne(page, values[0] ?? '');
        if (!found) break;
        const { spots, rows } = found;
        now = { spots, lessons: lessons.length, on: today, ...(rows && { rows }) };
      }
      if (!now) break;
    }
    if (!now) continue;
    blanks[name] = {
      ...now,
      spots: decided(now.spots, ...valuesOf(lessons, name)),
      ...(old.moves && { moves: old.moves }),
    };
    isFound = true;
  }
  return isFound ? { ...kind, blanks } : undefined;
}

const valuesOf = (lessons: { example: Example }[], name: string): [string[], string[]] => {
  const [first = [], ...others] = lessons.map(({ example }) => example.values[name] ?? []);
  return [others.flat(), first];
};

/** Does the page still show what it showed before? Then nothing moved. */
export const stillReads = (kind: PageKind, page: Page, { values }: Example, name: string) => {
  const blank = kind.blanks[name];
  return blank !== undefined && agreeing(blank, page, values[name] ?? []) !== undefined;
};

/** Remembers how a blank was changed. The newest way to get somewhere replaces the old one. */
export function withMove(kind: PageKind, name: string, move: Move): PageKind | undefined {
  const blank = kind.blanks[name];
  if (!blank) return undefined;
  const moves = blank.moves ?? [];
  const isKnown = moves.some((one) => JSON.stringify(one) === JSON.stringify(move));
  if (isKnown) return undefined;
  const others = moves.filter(({ from, to }) => from !== move.from || to !== move.to);
  const kept = [move, ...others].slice(0, 12);
  return { ...kind, blanks: { ...kind.blanks, [name]: { ...blank, moves: kept } } };
}

/** Forgets a way that did not work. */
export function withoutMove(kind: PageKind, name: string, move: Move): PageKind {
  const blank = kind.blanks[name];
  if (!blank) return kind;
  const moves = blank.moves?.filter((one) => JSON.stringify(one) !== JSON.stringify(move));
  return { ...kind, blanks: { ...kind.blanks, [name]: { ...blank, moves } } };
}
