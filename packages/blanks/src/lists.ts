import type { Page } from './page.ts';
import {
  type Found,
  isSame,
  isTold,
  readSpot,
  type Spot,
  spotsFor,
  vote,
  whereIs,
} from './spots.ts';

/**
 * What one row looks like: "li.result < ul.results". A row matches when it has at least these
 * names, because rows often differ a little, like "odd" and "even".
 */
export type RowName = string;

const MOST_TRIED = 20;

/** Splits "li.result.odd#x" into its tag and its other names. */
const partsOf = (name: string): string[] => name.match(/^[\w-]+|[.#][^.#[]+|\[[^\]]*\]/g) ?? [];

const covers = (wanted: string, name: string | undefined) => {
  const has = partsOf(name ?? '');
  return partsOf(wanted).every((part) => has.includes(part));
};

const shared = (one: string, other: string) =>
  partsOf(one)
    .filter((part) => partsOf(other).includes(part))
    .join('');

export function rowsOf(page: Page, row: RowName): number[] {
  const wanted = row.split(' < ');
  return [...page.pieces.keys()].filter((at) => {
    const chain = page.chain(at, wanted.length);
    return wanted.every((name, index) => {
      const up = chain[index];
      return up !== undefined && covers(name, page.pieces[up]?.name);
    });
  });
}

export interface Listed {
  rows: RowName[];
  spots: Spot[];
}

/** Learns a list from two or more of its values, in the order they are shown. */
export function learnList(page: Page, values: string[]): Listed | undefined {
  const [first = [], second = []] = values.slice(0, 2).map((value) => whereIs(page, value));
  const pairs = first
    .slice(0, MOST_TRIED)
    .flatMap((one) =>
      second.slice(0, MOST_TRIED).flatMap((other) => pairUp(page, one, other) ?? []),
    )
    // Two rows of one list are close together.
    .sort((a, b) => b.depth - a.depth);
  const tried = new Set<string>();
  for (const { one, other, rows: names } of pairs) {
    // One pair of rows holds the value in several ways: in the link, and in the row as a whole.
    const key = `${one.row} ${other.row}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const rows = [...new Set(names)].filter((name) => {
      const found = rowsOf(page, name);
      return found.includes(one.row) && found.includes(other.row);
    });
    const inRow = first.filter(({ at }) => at >= one.row && at < page.end(one.row));
    const spots = spotsFor(page, inRow, one.row).filter((spot) =>
      isSame(readSpot(page, spot, other.row) ?? '', other.found.value),
    );
    const isRight = rows.some((name) =>
      holds(page, [...columnOf(page, '', { rows: [name], spots }).cells.values()], values),
    );
    if (isRight) return { rows, spots };
  }
  return undefined;
}

/** All of these values, in this order. There may be others in between. */
export function holds(page: Page, list: (string | undefined)[], values: string[]): boolean {
  let at = 0;
  for (const value of list) {
    const wanted = values[at];
    if (wanted !== undefined && isTold(page, value, wanted)) at++;
  }
  return at === values.length;
}

/** The most exact name that still finds rows. */
export function findRows(page: Page, names: RowName[]): number[] {
  for (const name of names) {
    const rows = rowsOf(page, name);
    if (rows.length > 0) return rows;
  }
  return [];
}

export type Row = Record<string, string | null>;

/** One blank of a list: what it says in each row that has it. */
export interface Column {
  name: string;
  rows: number[];
  cells: Map<number, string>;
}

export function columnOf(
  page: Page,
  name: string,
  { rows = [], spots }: { rows?: RowName[] | undefined; spots: Spot[] },
): Column {
  const found = findRows(page, rows);
  const answers = found.flatMap((row) => {
    const answer = vote(spots.map((spot) => readSpot(page, spot, row)));
    return answer && 'sure' in answer ? [{ row, ...answer }] : [];
  });
  // Where only a few spots say something, a row has something else in that place.
  const most = Math.max(...answers.map(({ votes }) => votes));
  const cells = answers.flatMap(({ row, sure, votes }) =>
    votes >= Math.min(3, most / 3) ? [[row, sure] as const] : [],
  );
  return { name, rows: found, cells: new Map(cells) };
}

/**
 * Puts columns side by side. Some sites spread one thing over several rows in the same box, like
 * a title and then a line with its author. Those belong together too, up to the next title.
 */
export function joinColumns(page: Page, main: Column, columns: Column[]) {
  const rowsIn = ({ cells }: Column) => [...cells.keys()];
  const boxes = new Set(rowsIn(main).map(page.around));
  const near = columns.filter((one) => rowsIn(one).every((row) => boxes.has(page.around(row))));
  const first = (one: Column) => rowsIn(one)[0] ?? Number.POSITIVE_INFINITY;
  const leader = near.reduce((best, one) => (first(one) < first(best) ? one : best), main);
  const join = (base: Column) => {
    const same = near.filter((one) => rowsIn(one).some((row) => base.cells.has(row)));
    // A row that has nothing to say is still a row. But "every tr" is not what they look like.
    const all = base.cells.size * 2 > base.rows.length ? base.rows : [];
    const starts = [...new Set([...all, ...[base, ...same].flatMap(rowsIn)])].sort((a, b) => a - b);
    const rows = starts.map((): Row => ({}));
    const apart: string[] = [];
    for (const one of columns) {
      const places = rowsIn(one).map((row) => starts.findLastIndex((start) => start <= row));
      const isClear = !places.includes(-1) && new Set(places).size === places.length;
      if (!near.includes(one) || !isClear) {
        apart.push(one.name);
        continue;
      }
      for (const row of rows) row[one.name] = null;
      const values = [...one.cells.values()];
      for (const [index, place] of places.entries()) {
        const row = rows[place];
        if (row) row[one.name] = values[index] ?? null;
      }
    }
    const isEmpty = (row: Row) => Object.values(row).every((value) => value === null);
    return { rows: rows.filter((row) => !isEmpty(row)), apart };
  };
  const together = join(leader);
  return together.apart.includes(main.name) ? join(main) : together;
}

/** The two rows these are in: the biggest boxes around each that don't hold the other. */
function pairUp(page: Page, one: Found, other: Found) {
  const [up, down] = [one, other].map(({ at }) => page.chain(at, Number.POSITIVE_INFINITY));
  const both = up?.find((at) => down?.includes(at));
  const [row, otherRow] = [up, down].map((chain) => chain?.[chain.indexOf(both ?? -1) - 1]);
  if (both === undefined || row === undefined || otherRow === undefined) return undefined;
  if (row >= otherRow) return undefined;
  const name = shared(page.pieces[row]?.name ?? '', page.pieces[otherRow]?.name ?? '');
  // Both must be the same kind of box, and "div" alone says nothing.
  if (page.tag(row) !== page.tag(otherRow)) return undefined;
  const around = page.chain(both, 2).map((at) => page.pieces[at]?.name ?? '');
  const rows = [2, 1, 0].map((most) => [name, ...around.slice(0, most)].join(' < '));
  return {
    one: { row, found: one },
    other: { row: otherRow, found: other },
    depth: page.chain(both, Number.POSITIVE_INFINITY).length,
    rows: rows.filter((text, index) => index < 2 || /[.#[]/.test(text)),
  };
}
