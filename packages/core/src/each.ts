import { inQuotes, MatchaError, type OutputOf } from '@matcha/protocol';
import { readCsv } from './csv.ts';
import { NO_CHANGE } from './outline.ts';
import { isForAll, MADE } from './steps.ts';

type Ran = OutputOf<'run'>;
type Row = Record<string, string>;
type Shown = NonNullable<Ran['each']>['rows'];

/** One command should come back while someone still waits for it. */
const MOST_ROWS = 1000;
/** Letters to show of all rows together. Programs that agents run in cut off what is much longer. */
const MOST_LETTERS = 20_000;
const MOST_NEWS = 5;
/** Enough of a value to know the row by. */
const LONGEST_VALUE = 40;

/** Reads a table: CSV with the names on top, or JSON with one object for each row. */
export function readTable(text: string): Row[] {
  const start = text.replace(/^\uFEFF/, '').trim();
  const rows = /^[[{]/.test(start) ? fromJson(start) : fromCsv(text);
  if (rows.length === 0) throw wrong('There are no rows in that table.');
  if (rows.length <= MOST_ROWS) return rows;
  throw wrong(
    `That table has ${rows.length} rows, and one command does up to ${MOST_ROWS}. So make a few of it.`,
  );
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

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Which rows are meant with "2-40", "17,23" or "2-", counted from 1. */
export function rowsMeant(words: string, count: number): number[] {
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
  atOnce: number;
  /** What the steps read, in the order that someone wrote it. */
  names: string[];
  url: string;
  max?: number | undefined;
  /** Does it for one of them. `hears` gets what went wrong, and not only the words for it. */
  run: (row: Row, hears: (error: Error) => void) => Promise<Ran>;
}

/**
 * Does the same for every row. The first one goes alone: what is wrong with it is mostly wrong with all of
 * them. And when one says something that holds for the whole site, the others are left as they are.
 */
export async function forEach({ rows, numbers, atOnce, names, url, max, run }: How): Promise<Ran> {
  const [first = {}] = rows;
  const others =
    rows.length > 1 ? ` This was the first of ${rows.length}, so the others were not tried.` : '';
  const ran: Ran[] = [];
  const problems: Ran['problems'] = [];
  const begun = new Set<number>([0]);
  let isOver = false;
  const hears = (error: Error) => {
    isOver ||= isForAll(error);
  };
  try {
    const one = await run(first, hears);
    const [problem, ...more] = one.problems;
    if (problem) {
      return { ...one, problems: [{ ...problem, problem: problem.problem + others }, ...more] };
    }
    ran[0] = one;
  } catch (error) {
    if (!(error instanceof MatchaError)) throw error;
    const { code, message, next, cause } = error;
    throw new MatchaError(code, message + others, { next, cause });
  }
  const worker = async () => {
    while (!isOver && begun.size < rows.length) {
      const at = begun.size;
      begun.add(at);
      const row = rows[at] ?? {};
      try {
        const one = await run(row, hears);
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
  await Promise.all(Array.from({ length: Math.min(atOnce, rows.length - 1) }, worker));

  const all = ran.flatMap((one, at) => {
    const given = rows[at] ?? {};
    // What was sent is known. So this only has to show which row it was.
    return rowsOf(one).map((row) => ({
      ...(isOnlyMade(row) ? inShort(given) : given),
      ...Object.fromEntries(
        names.flatMap((name) => (name in row ? [[name, row[name] ?? null]] : [])),
      ),
      ...row,
    }));
  });
  const failed = new Set(problems.map(({ name }) => name)).size;
  const left = rows.length - begun.size;
  const news = new Set(ran.flatMap((one) => one.notices));
  return {
    ...{ tab: '', url, title: '', hidden: [], did: [], seen: [], ...NO_CHANGE, left_out: 0 },
    notices: [...news].slice(0, MOST_NEWS),
    problems: problems.toSorted((a, b) => rowIn(a.name) - rowIn(b.name)),
    not_done: left > 0 ? [inWords(numbers.slice(begun.size))] : [],
    each: { of: rows.length, done: begun.size - failed, ...cut(all, max) },
  };
}

const rowIn = (name: string) => Number(/\d+/.exec(name)?.[0]);
/** Like "rows 40-99", which is what "--rows" takes. */
function inWords(numbers: number[]): string {
  const spans: [number, number][] = [];
  for (const one of numbers) {
    const last = spans.at(-1);
    if (last && one === last[1] + 1) last[1] = one;
    else spans.push([one, one]);
  }
  return `rows ${spans.map(([from, to]) => (from === to ? from : `${from}-${to}`)).join(',')}`;
}
const nameOf = (number: number | undefined, row: Row) => {
  const some = Object.entries(inShort(row)).map(
    ([name, value]) => `${name}=${/^[\w./:-]+$/.test(value) ? value : inQuotes(value)}`,
  );
  return `row ${number} (${some.join(' ')})`;
};
const inShort = (row: Row): Row =>
  Object.fromEntries(
    Object.entries(row).map(([name, value]) => [
      name,
      value.length > LONGEST_VALUE ? `${value.slice(0, LONGEST_VALUE - 1)}…` : value,
    ]),
  );
const isOnlyMade = (row: object) => Object.keys(row).join() === MADE;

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

function cut(rows: Shown, max = MOST_LETTERS): { rows: Shown; left_out: number } {
  let left = max;
  const end = rows.findIndex((row) => {
    for (const value of Object.values(row)) left -= (value?.length ?? 0) + 1;
    return left < 0;
  });
  const shown = end < 0 ? rows : rows.slice(0, Math.max(1, end));
  return { rows: shown, left_out: rows.length - shown.length };
}
