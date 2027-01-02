import { inQuotes, MatchaError, type OutputOf } from '@matcha/protocol';
import { readCsv } from './csv.ts';
import { type Leads, type Led, sayLed } from './led.ts';
import { NO_CHANGE } from './outline.ts';
import { isForAll } from './steps.ts';

type Ran = OutputOf<'run'>;
type Row = Record<string, string>;
type Shown = NonNullable<Ran['each']>['rows'];

/** One command should come back while someone still waits for it. */
const MOST_ROWS = 1000;
/** Letters to show of all rows together. Programs that agents run in cut off what is much longer. */
const MOST_LETTERS = 20_000;
/** When all was only to be done, a few rows show that it was. */
const MOST_LETTERS_DONE = 1_000;
const MOST_NEWS = 5;
const MOST_SPANS = 5;
/** Enough of a value to know the row by. */
const LONGEST_VALUE = 40;

/** Reads a table: CSV with the names on top, or JSON with one object for each row. */
export function readTable(text: string): Row[] {
  const start = text.replace(/^\uFEFF/, '').trim();
  const rows = /^[[{]/.test(start) ? fromJson(start) : fromCsv(text);
  if (rows.length === 0) throw wrong('There are no rows in that table.');
  return rows;
}

/** A table that a site gives. Undefined when it is none after all. */
export function tableIn(text: string): Row[] | undefined {
  try {
    return readTable(text);
  } catch {
    return undefined;
  }
}

const wrong = (problem: string) => new MatchaError('BAD_INPUT', problem, { next: 'docs many' });

function fromCsv(text: string): Row[] {
  const [line = ''] = text.split(/[\r\n]/, 1);
  // Some countries write 4,50, so there it is a ";" that ends a cell.
  const end = line.includes(',') ? ',' : (/[;\t]/.exec(line)?.[0] ?? ',');
  const [names = [], ...rows] = readCsv(text, {
    ...{ end, how: 'Put text in quotes when it has a comma, a quote or a line break in it.' },
  });
  return rows.map((cells, at) => {
    const more = cells.slice(names.length).some(Boolean);
    // One comma too many, and all that comes after it would go in the wrong place.
    if (more || cells.length < names.length) {
      throw wrong(
        `Row ${at + 1} has ${cells.length} cells, and there are ${names.length} names on top. Nothing was done. Put text in quotes when it has a comma in it.`,
      );
    }
    return Object.fromEntries(names.map((name, nth) => [name.trim(), cells[nth] ?? '']));
  });
}

function fromJson(text: string): Row[] {
  const all = parsed(text) ?? text.split(/\r?\n/).map((line) => line.trim() && parsed(line));
  const rows = (Array.isArray(all) ? all : [all]).filter((one) => one !== '');
  return rows.map((row, at) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw wrong(`Row ${at + 1} should be like {"title": "Tea"}. Nothing was done.`);
    }
    return Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        if (typeof value !== 'object' || value === null) return [name, String(value ?? '')];
        throw wrong(`Row ${at + 1}: ${name} has to be a text. Nothing was done.`);
      }),
    );
  });
}

/** A number stays the way it is written there: many ids have more digits than JavaScript can hold. */
const asWritten = (_: string, value: unknown, { source }: { source?: string } = {}) =>
  typeof value === 'number' ? (source ?? value) : value;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text, asWritten);
  } catch {
    return undefined;
  }
}

/** Which rows to do now, of a table with that many. */
export function rowsToDo(words: string | undefined, count: number): number[] {
  const rows = rowsMeant(words ?? '1-', count);
  const [from, to, next] = [rows[0], rows[MOST_ROWS - 1], rows[MOST_ROWS]];
  if (next === undefined) return rows;
  throw wrong(
    `Those are ${rows.length} rows, and one command does up to ${MOST_ROWS}. So do them in parts: --rows ${from}-${to}, and then --rows ${next}-.`,
  );
}

/** Which rows are meant with "2-40", "17,23" or "2-", counted from 1. */
function rowsMeant(words: string, count: number): number[] {
  const all = words.split(',').flatMap((word) => {
    const [, from = '', to] = /^\s*(\d+)\s*(?:-\s*(\d*))?\s*$/.exec(word) ?? [];
    const first = Number(from);
    const last = to === undefined ? first : Number(to || count);
    if (first < 1 || last < first || last > count) {
      throw wrong(
        `"${word.trim()}" is not in this table: it has ${count} rows. Say it like 2-${count}, or 2- for all but the first.`,
      );
    }
    return Array.from({ length: last - first + 1 }, (_, at) => first + at);
  });
  return [...new Set(all)].toSorted((a, b) => a - b);
}

interface How {
  rows: Row[];
  /** Which row of the table each one is. People count from 1. */
  numbers: number[];
  /** What else the table says about each of them. */
  unused: Row[];
  /** How many at the same time, once they no longer go alone. */
  atOnce: () => number;
  /** What the steps read, in the order that someone wrote it. */
  names: string[];
  url: string;
  max?: number | undefined;
  /** All that comes back was asked for, also where nobody can say before how that is called. */
  isAsked?: boolean;
  /** It changes something, and nobody asked for anything that is there. */
  isOnlyDone?: boolean;
  /** The first one always goes alone. While this says so, the next ones do too. */
  isAlone?: () => boolean;
  /** Which one goes after which, when that is not as in the table. */
  order?: number[];
  /** Does it for one of them. */
  run: (row: Row, hears: Hears, leads: Leads) => Promise<Ran>;
}

/** Gets what went wrong, and not only the words for it. With `isOver`, the others would end like it. */
export type Hears = (error: Error, isOver?: boolean) => void;

/**
 * Does the same for every row. The first one goes alone: what is wrong with it is mostly wrong with all of
 * them. And when one says something that holds for the whole site, the others are left as they are.
 */
export async function forEach(how: How): Promise<Ran> {
  const { rows, numbers, atOnce, names, url, max, run, isAlone = () => false, isOnlyDone } = how;
  const order = how.order ?? [...rows.keys()];
  const isAsked = how.isAsked ?? names.length > 0;
  const [first = {}] = rows;
  const others =
    rows.length > 1 ? ` This was the first of ${rows.length}, so the others were not tried.` : '';
  const ran: Ran[] = [];
  const problems: Ran['problems'] = [];
  const begun = new Set<number>([0]);
  /** Where a site led after something was sent, and for which row. */
  const led = new Map<Led, number>();
  const leadsFor = (at: number) => (all: Led[]) => {
    for (const one of all) led.set(one, numbers[at] ?? 0);
  };
  let isOver = false;
  const hears: Hears = (error, isLast = isForAll(error)) => {
    isOver ||= isLast;
  };
  try {
    const one = await run(first, hears, leadsFor(0));
    const [problem, ...more] = one.problems;
    if (problem) {
      return {
        ...one,
        notices: [...one.notices, ...sayLed([...led.keys()])],
        problems: [{ ...problem, problem: problem.problem + others }, ...more],
      };
    }
    ran[0] = one;
  } catch (error) {
    if (!(error instanceof MatchaError)) throw error;
    const { code, message, next, cause } = error;
    throw new MatchaError(code, message + others, { next, cause });
  }
  const worker = async (goesOn = () => true) => {
    while (!isOver && begun.size < rows.length && goesOn()) {
      const at = order[begun.size] ?? 0;
      begun.add(at);
      const row = rows[at] ?? {};
      try {
        const one = await run(row, hears, leadsFor(at));
        ran[at] = one;
        problems.push(
          ...one.problems.map(({ problem }) => ({ name: nameOf(numbers[at], row), problem })),
        );
      } catch (error) {
        if (!(error instanceof MatchaError)) isOver = true;
        if (!(error instanceof MatchaError)) throw error;
        hears(error);
        problems.push({ name: nameOf(numbers[at], row), problem: error.message });
      }
    }
  };
  await worker(isAlone);
  await Promise.all(Array.from({ length: Math.min(atOnce(), rows.length - 1) }, () => worker()));

  const came = ran.map(rowsOf);
  const { notices, same } = compared(came, how);
  // What was sent is known. So what came back only has to show which row it was, and what is new in it.
  const known = isAsked ? [] : knownIn(came, rows, same);
  const all = came.flatMap((some, at) => {
    const given = rows[at] ?? {};
    return some.map((row) => ({
      ...(isAsked || 'seen' in row ? given : inShort(given)),
      ...Object.fromEntries(
        names.flatMap((name) => (name in row ? [[name, row[name] ?? null]] : [])),
      ),
      ...Object.fromEntries(Object.entries(row).filter(([name]) => !known.includes(name))),
    }));
  });
  const whose = (those: Led[]) => {
    const its = [...new Set(those.map((one) => led.get(one) ?? 0))].toSorted((a, b) => a - b);
    return `For ${its.length === rows.length ? `all ${its.length} rows` : whichRows(its)}, `;
  };
  const failed = new Set(problems.map(({ name }) => name)).size;
  const left = numbers.filter((_, at) => !begun.has(at));
  const isSilent = (at: number) => {
    const { notices = [], problems = [] } = ran[at] ?? {};
    return came[at]?.length === 0 && notices.length + problems.length === 0;
  };
  const silent = numbers.filter((_, at) => isSilent(at));
  // Many sites never say more than that it worked.
  if (silent.length > 0 && (names.length > 0 || all.length > 0)) {
    const isOne = silent.length === 1;
    const which = whichRows(silent);
    notices.push(
      isAsked
        ? `Nothing came back for ${which}, so ${isOne ? 'it is' : 'they are'} not in the table here.`
        : `For ${which}, the site only said that it worked. So ${isOne ? 'it is' : 'they are'} not in the table here, and ${isOne ? 'it is' : 'they are'} done.`,
    );
  }
  return {
    ...{ tab: '', url, title: '', hidden: [], did: [], seen: [], ...NO_CHANGE, left_out: 0 },
    notices: [
      ...sayLed([...led.keys()], whose),
      ...notices,
      ...newsOf(ran, numbers).slice(0, MOST_NEWS),
    ],
    problems: problems.toSorted((a, b) => rowIn(a.name) - rowIn(b.name)),
    not_done: left.length > 0 ? [inWords(left)] : [],
    each: {
      ...{ of: rows.length, done: begun.size - failed },
      ...cut(all, max ?? (isOnlyDone ? MOST_LETTERS_DONE : MOST_LETTERS)),
      ...(isOnlyDone && { is_only_done: true }),
    },
  };
}

/** What came with the answers. When that is not so for all of them, it says for which. */
function newsOf(ran: Ran[], numbers: number[]): string[] {
  const all = ran.flatMap(({ notices }, at) =>
    [...new Set(notices)].map((notice) => ({ notice, number: numbers[at] ?? 0 })),
  );
  const count = ran.filter(Boolean).length;
  return [...Map.groupBy(all, ({ notice }) => notice)].map(([notice, those]) => {
    const which = whichRows(those.map(({ number }) => number));
    return those.length === count ? notice : `${which.replace(/^r/, 'R')}: ${notice}`;
  });
}

/** Like "row 7" or "rows 2,5-9". Hundreds of them are only counted, with a few to look at. */
export function whichRows(numbers: number[]): string {
  const spans = spansOf(numbers);
  if (spans.length > MOST_SPANS) {
    return `${numbers.length} rows (like ${spans.slice(0, MOST_SPANS).join(',')})`;
  }
  return numbers.length === 1 ? `row ${numbers[0]}` : inWords(numbers);
}
const rowIn = (name: string) => Number(/\d+/.exec(name)?.[0]);
/** Like "rows 40-99", which is what "--rows" takes. */
const inWords = (numbers: number[]): string => `rows ${spansOf(numbers).join(',')}`;
function spansOf(numbers: number[]): string[] {
  const spans: [number, number][] = [];
  for (const one of numbers) {
    const last = spans.at(-1);
    if (last && one === last[1] + 1) last[1] = one;
    else spans.push([one, one]);
  }
  return spans.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`));
}
const nameOf = (number: number | undefined, row: Row) => {
  const some = Object.entries(inShort(row)).map(
    ([name, value]) => `${name}=${/^[\w./:-]+$/.test(value) ? value : inQuotes(value)}`,
  );
  return `row ${number} (${some.join(' ')})`;
};
const cutTo = (value: string) =>
  value.length > LONGEST_VALUE ? `${value.slice(0, LONGEST_VALUE - 1)}…` : value;
const inShort = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cutTo(value)]));

/** Is it the same text? A long one can be cut. */
function isSame(given: string, came: string): boolean {
  const [one = '', other = ''] = [given, came].map((text) => text.replaceAll(/\s+/g, ' ').trim());
  return one === other || (other.endsWith('…') && one.startsWith(other.slice(0, -1)));
}
const isCalled = (name: string) => (other: string) => other.toLowerCase() === name.toLowerCase();

/**
 * A table can say more than the shortcut needs, like the title beside the number. When the site says the
 * same, each row was about the right thing. And when it does not, someone has to know that.
 */
function compared(came: Shown[], { unused, numbers }: How): { notices: string[]; same: string[] } {
  const [same, silent, notices]: [string[], string[], string[]] = [[], [], []];
  for (const name of Object.keys(unused[0] ?? {})) {
    const found = came.flatMap((some, at) => {
      const says = some.flatMap((row) => {
        const value = row[Object.keys(row).find(isCalled(name)) ?? ''];
        // What is hidden there says nothing about it.
        return value && !/\[(?:hidden|secret)\b/.test(value) ? value : [];
      });
      const given = unused[at]?.[name] ?? '';
      return says.length > 0 ? [{ at, is: says.some((one) => isSame(given, one)) }] : [];
    });
    const others = found.filter(({ is }) => !is).map(({ at }) => numbers[at] ?? 0);
    if (found.length === 0) silent.push(name);
    else if (others.length === 0) same.push(name);
    // What it says there can be anything, so that is only in the table.
    else {
      notices.push(
        `In ${whichRows(others)}, the site has another ${name} than the table. Are those the right ones?`,
      );
    }
  }
  if (same.length > 0) notices.push(`The site has the same ${same.join(' and ')} as the table.`);
  if (silent.length > 0) notices.push(`Not used from the table: ${silent.join(', ')}.`);
  return { notices, same };
}

/** The columns that say nothing new: the table has the same in all of its rows. */
function knownIn(came: Shown[], rows: Row[], same: string[]): string[] {
  const names = new Set(came.flat().flatMap((row) => Object.keys(row)));
  const isKnown = (name: string) =>
    came.every((some, at) => {
      const given = Object.values(rows[at] ?? {});
      return some.every((row) => given.some((value) => isSame(value, row[name] ?? '')));
    });
  return [...names].filter(
    (name) => name !== 'seen' && (same.some(isCalled(name)) || isKnown(name)),
  );
}

/** What came back for one of them. Mostly that is one row too, but it can be a list. */
export function rowsOf({ data = [], seen }: Pick<Ran, 'data' | 'seen'>): Shown {
  const lists = data.flatMap((one) => Object.entries(one.lists ?? {}));
  const own = {
    ...Object.fromEntries(lists.map(([name, { rows }]) => [name, inOne(rows)])),
    ...Object.assign({}, ...data.map(({ values }) => values)),
    ...(seen.length > 0 && { seen: seen.join('\n') }),
  };
  const rows = data.flatMap((one) => one.rows ?? []);
  if (rows.length > 0) return rows.map((row) => ({ ...own, ...row }));
  return Object.keys(own).length > 0 ? [own] : [];
}

const inOne = (rows: Shown) =>
  rows.map((row) => Object.values(row).filter(Boolean).join(' ')).join(', ');

function cut(rows: Shown, max: number): { rows: Shown; left_out: number } {
  let left = max;
  const end = rows.findIndex((row) => {
    for (const value of Object.values(row)) left -= (value?.length ?? 0) + 1;
    return left < 0;
  });
  const shown = end < 0 ? rows : rows.slice(0, Math.max(1, end));
  return { rows: shown, left_out: rows.length - shown.length };
}
