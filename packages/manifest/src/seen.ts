import { onlyOnes, shorter } from './data.ts';
import { allAt, isCss, isGroup, isNote, type Path, pick, plain, short, textOf } from './fields.ts';
import {
  AS_WORDS,
  type Beside,
  bare,
  countedIn,
  type Doubt,
  isAlways,
  isRough,
  isWritten,
  labelledIn,
  MOST_OTHERS,
  middle,
  oddness,
  pathsIn,
  type ShownParts,
  shortWay,
  textAt,
  usualLength,
  without,
} from './shown.ts';
import type { PageWords } from './words.ts';

/** What someone saw on a page and wants to know from now on, by the name that they gave it. */
export type Seen = Record<string, string>;

/** A place in some data that says what someone saw. */
interface Place {
  /** With the number of each thing that is in a list. */
  path: Path;
  /** Where in that way it is one of many. */
  many: number[];
  /** It says that, and nothing else. */
  isAll: boolean;
  /** What the page calls it there. */
  label?: string | undefined;
}

/** A menu says "flex" on the page about grid too, so there it is not the name of what the page is about. */
function isInMenu(path: Path, text: string, { asked, other }: Beside): boolean {
  return without(asked)(text) !== text && plain(textAt(other, path) ?? '') === text;
}

/** A place that is called like what was asked for: only the page about flex has a "#flex". */
function isItsAlone(path: Path, { asked = [], other }: Beside): boolean {
  const names = path.filter(isCss).flatMap((css) => css.match(/#[\w-]+|=[^\]]+(?=\])/g) ?? []);
  const words = names.flatMap((name) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const isNamed = asked.some((one) => words.includes(one.toLowerCase()));
  return isNamed && textAt(other, path) === undefined;
}

const LONG = 40;
/** The words are only a part of what is said there. More than that around them is another text. */
const AROUND = 3;

/** Does some data say what someone saw, or is that a part of it? They wrote it the way that the page has it, like "1,234". */
export function sayer(
  page: PageWords,
  text: string,
): (value: string) => 'all' | 'part' | undefined {
  const wanted = page.said(text).ways[0]?.join(' ') ?? '';
  const isLink = /^(?:https?:)?\/\/?\S+$/.test(text);
  const whole = (address: string) => bare(URL.parse(address, page.url)?.href ?? address);
  return (value) => {
    if (isLink) return whole(value) === whole(text) ? 'all' : undefined;
    // "#2" is the name of something, and nobody counts with it.
    if (/^\d+$/.test(text) && /^#\d+$/.test(value)) return undefined;
    const said = page.said(value).ways.map((way) => way.join(' '));
    if (wanted === '' || said.length === 0) return undefined;
    const [first = ''] = said;
    const isCut = wanted.length > LONG && first.startsWith(wanted);
    // "flat-tea-pot" is how an address says "Flat tea pot".
    const isOfAddress = /\s/.test(text.trim()) && /^[^\s]+[-_][^\s]+$/.test(value);
    if (isCut || said.includes(wanted)) return isOfAddress ? 'part' : 'all';
    const isIn = ` ${first} `.includes(` ${wanted} `);
    return isIn && first.length <= wanted.length * AROUND ? 'part' : undefined;
  };
}

/** All places in some data that say what someone saw, for each name. */
function placesIn(
  data: unknown,
  page: PageWords,
  seen: Seen,
  beside: Beside,
): Map<string, Place[]> {
  const found = new Map<string, Place[]>(Object.keys(seen).map((name) => [name, []]));
  const sayers = Object.entries(seen).map(([name, text]) => ({ name, says: sayer(page, text) }));
  const add = (path: Path, many: number[], text: string, label?: string, isCounted = false) => {
    if (isItsAlone(path, beside) || isInMenu(path, text, beside)) return;
    for (const { name, says } of sayers) {
      const how = isCounted && !isCalled([], name, label) ? undefined : says(text);
      if (how) found.get(name)?.push({ path, many, isAll: how === 'all', label });
    }
  };
  const walk = (value: unknown, path: Path, many: number[]): void => {
    if (Array.isArray(value)) {
      const isAlone =
        value.length === 1 && isGroup(value[0]) && (beside.isOne || isCss(path.at(-1)));
      const more = isAlone ? many : [...many, path.length];
      for (const [at, one] of value.entries()) walk(one, [...path, at], more);
    } else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (!isNote(name)) walk(one, [...path, name], many);
      }
    } else if (typeof value === 'string' || typeof value === 'number') {
      add(path, many, plain(String(value)));
    } else if (typeof value === 'boolean') {
      // No page shows that. But someone who looked at the data can ask for it by its name.
      for (const [name, places] of found) {
        const isIt = seen[name] === String(value) && isCalled(path, name);
        if (isIt) places.push({ path, many, isAll: true });
      }
    }
  };
  walk(data, [], []);
  for (const { path, label } of labelledIn(data, beside)) {
    add(path, [], textAt(data, path) ?? '', label);
  }
  for (const { path, label } of countedIn(data)) {
    add(path, [], textAt(data, path) ?? '', label, true);
  }
  for (const [name, places] of found) {
    if (places.some(({ isAll }) => isAll)) {
      found.set(
        name,
        places.filter(({ isAll }) => isAll),
      );
    }
  }
  return found;
}

/** "closed" is what the site calls closedCount, or "2 Closed". */
function isCalled(path: Path, name: string, label?: string): boolean {
  const small = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
  const names = path.filter((part) => typeof part === 'string' && !isRough(part)).slice(-2);
  const [its, wanted] = [[...names, label ?? ''].map((one) => small(String(one))), small(name)];
  return its.some((one) => one.length > 2 && (one.includes(wanted) || wanted.includes(one)));
}

const parentOf = (path: Path) => textOf(path.slice(0, -1));

/** Of all the places that say it, the one that is most likely the one that was meant. */
function bestOf(
  name: string,
  places: Place[],
  { parent, other, isLike }: Beside & { parent?: string | undefined } = {},
): Place | undefined {
  const rank = ({ path, label }: Place) =>
    oddness(path) +
    // What another one of the same kind does not have there is only there by chance.
    (isLike && textAt(other, path) === undefined ? 25 : 0) -
    (isCalled(path, name, label) ? 15 : 0) -
    (parent !== undefined && parentOf(path) === parent ? 12 : 0);
  return places.toSorted((a, b) => rank(a) - rank(b))[0];
}

/** One thing in a list, with all that was seen of it. */
interface Element {
  /** Up to its own number. */
  path: Path;
  its: Map<string, Place[]>;
}

function elementsIn(found: Map<string, Place[]>): Element[] {
  const all = new Map<string, Element>();
  for (const [name, places] of found) {
    for (const place of places) {
      for (const at of place.many) {
        const path = place.path.slice(0, at + 1);
        const key = textOf(path);
        const element = all.get(key) ?? { path, its: new Map<string, Place[]>() };
        element.its.set(name, [...(element.its.get(name) ?? []), place]);
        all.set(key, element);
      }
    }
  }
  return [...all.values()];
}

interface Rows {
  way: Path;
  rows: unknown[];
  fields: Map<string, Path>;
  worth: number;
}

const MOST_ROWS = 40;
/** In so many of all lists it has to be as in this one, to take them all. */
const ENOUGH = 0.6;

/** All that are like this one, and where in each of them the same thing is said. */
function rowsLike(data: unknown, { path, its }: Element, seen: Seen, page: PageWords): Rows {
  const at = path.length - 1;
  const [row] = allAt(data, path);
  /** How many there usually are in the lists inside of each row. */
  const lists: number[] = [];
  const inRow = (name: string, place: Place): Path => {
    const inside = place.path.slice(at + 1);
    const whole = inside.map((part, index) => {
      const isMany = place.many.includes(at + 1 + index) && !isCss(inside[index - 1]);
      return isMany ? true : part;
    });
    const says = sayer(page, seen[name] ?? '');
    // In one row all names of the authors are one value. By itself a list like that would be the rows.
    const isSame = its.size > 1 && says(textAt(row, whole) ?? '') === 'all';
    if (!isSame) {
      for (const [index, part] of whole.entries()) if (part === true) lists.push(index);
    }
    return isSame ? whole : inside;
  };
  const one: Path = path.slice(0, -1);
  const beside = allAt(data, [...one, true]);
  const fields = new Map(
    [...its].flatMap(([name, places]) => {
      const sure = places.filter((place) => !isLoose(beside, place.path.slice(at + 1)));
      const best = bestOf(name, sure);
      return best ? [[name, inRow(name, best)] as const] : [];
    }),
  );
  const all: Path = one.map((part, index) => {
    const isMany = typeof part === 'number' && !isCss(one[index - 1]);
    return isMany ? true : part;
  });
  const isWhole = (row: unknown) =>
    [...fields.values()].every((field) => textAt(row, field) !== undefined);
  const rowsOf = (way: Path) => allAt(data, [...way, true]);
  const share = (rows: unknown[]) => rows.filter(isWhole).length / Math.max(1, rows.length);
  // The same kind of list can be there more than once, for each part of a page.
  const way = share(rowsOf(all)) >= share(rowsOf(one)) * ENOUGH ? all : one;
  const rows = rowsOf(way);
  const sizes = allAt(data, way).map((list) => (Array.isArray(list) ? list.length : 0));
  // A text in pieces is also a list, but nobody thinks of it as one.
  const isPieces = sizes.length > 1 && middle(sizes) <= 1;
  const worth =
    Math.min(rows.filter(isWhole).length, MOST_ROWS) *
    (isPieces ? 0.3 : 1) *
    // Data says what it is, and a page can look different next week.
    (isWritten(way) ? 0.5 : 1) *
    0.3 ** lists.length *
    (rows.length > 1 ? 1 : 0.5);
  return { way: [...way, true], rows, fields, worth };
}

/**
 * One link of many can say "MIT", and that does not make the others a license. So something has to say what
 * the list is: its name, or something else that someone saw in the same row. After a search it is the answer.
 */
function isKnownList({ way, rows, fields }: Rows, { isSearch }: Beside): boolean {
  if (isSearch || fields.size > 1) return true;
  return [...fields].every(([name, path]) => {
    const isOnly = saidIn(rows, path).length < 2 && !rows.some((row) => isNthOf(row, path));
    return isOnly || (name.length > 2 && [way, path].some((one) => isCalled(one, name)));
  });
}

/** Is it one by its number, like the third link? On another page the third one is something else. */
const isNthOf = (data: unknown, path: Path): boolean =>
  path.some((part, at) => {
    const lists = typeof part === 'number' ? allAt(data, path.slice(0, at)) : [];
    return lists.some((list) => Array.isArray(list) && list.length > 1);
  });

/** The third link, where one row has five of them, and the next one two. */
const isLoose = (rows: unknown[], path: Path): boolean =>
  path.some((part, at) => {
    if (typeof part !== 'number' || part === 0 || !isCss(path[at - 1])) return false;
    const lists = rows.flatMap((row) => allAt(row, path.slice(0, at))).filter(Array.isArray);
    const isMany = lists.length > 1 && lists.some(({ length }) => length > 1);
    return isMany && usualLength(lists) === undefined;
  });

const saidIn = (rows: unknown[], path: Path) =>
  rows.map((row) => plain(textAt(row, path) ?? '')).filter(Boolean);

const MOST_TOLD = 3;
function doubtsAbout({ way, rows, fields }: Rows, seen: Seen, page: PageWords): Doubt[] {
  return [...fields].map(([name, inRow]) => {
    const says = sayer(page, seen[name] ?? '');
    const all = saidIn(rows, inRow);
    const others = [...new Set(all.filter((text) => !says(text)))].slice(0, MOST_TOLD);
    const path = [...way, ...inRow];
    return { name, path, count: all.length, others: others.map((text) => short(text, LONG)) };
  });
}

/** Someone saw all of that on one thing, so one row has to say it all. */
function isTogether(data: unknown, { way, fields }: Rows, seen: Seen, page: PageWords): boolean {
  const all = [...fields].map(([name, path]): [string, Path] => [name, [...way, ...path]]);
  const says = new Map(all.map(([name]) => [name, sayer(page, seen[name] ?? '')]));
  return pick(data, Object.fromEntries(all)).rows.some((row) =>
    Object.entries(row).every(([name, value]) => says.get(name)?.(plain(String(value ?? '')))),
  );
}

/**
 * Where some data says what someone saw on the page. When that is one of many, like the first of all that
 * was found, it gives the way to all of them. It says what it could not find too.
 */
export function seenIn(
  data: unknown,
  page: PageWords,
  seen: Seen,
  beside: Beside = {},
): ShownParts | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const found = placesIn(data, page, seen, beside);
  const names = [...found].filter(([, places]) => places.length > 0).map(([name]) => name);
  if (names.length === 0) return undefined;

  const alone = new Map(
    names.map((name) => [name, (found.get(name) ?? []).filter(({ many }) => many.length === 0)]),
  );
  const lists = new Map<Element, Rows | undefined>();
  const listOf = (element: Element) => {
    if (!lists.has(element)) {
      const list = rowsLike(data, element, seen, page);
      lists.set(element, isTogether(data, list, seen, page) ? list : undefined);
    }
    return lists.get(element);
  };
  const all = elementsIn(found);
  const isInOne = all.some(
    (one) =>
      names.every((name) => one.its.has(name) || alone.get(name)?.length) &&
      listOf(one) !== undefined,
  );
  if (beside.isOne || !isInOne) {
    // Each of them can be in a block of its own, and then a name tells which one.
    const onlyOne = onlyOnes(data);
    for (const [name, places] of alone) {
      if (places.length > 0) continue;
      const only = (found.get(name) ?? []).flatMap(({ path, isAll }): Place[] => {
        const way = onlyOne(path);
        return way && !isNthOf(data, way) ? [{ path: way, many: [], isAll }] : [];
      });
      alone.set(name, only);
    }
  }
  const isFact = (name: string) => (alone.get(name) ?? []).length > 0;
  const parents = Map.groupBy(
    names.flatMap((name) =>
      [...new Set((alone.get(name) ?? []).map(({ path }) => parentOf(path)))].map((parent) => ({
        name,
        parent,
      })),
    ),
    ({ parent }) => parent,
  );
  const [parent, together = []] =
    [...parents].toSorted(([, a], [, b]) => b.length - a.length)[0] ?? [];
  const inRows = names.filter((name) => !isFact(name));
  const elements = all.filter(
    (one) => inRows.every((name) => one.its.has(name)) && listOf(one) !== undefined,
  );
  const most = Math.max(0, ...elements.map(({ its }) => its.size));
  const isNth = ({ path }: Place) => textOf(path).includes(':nth-child(');
  // The sixth thing that a search found is another one next time.
  const isOneOfThose =
    beside.isSearch && names.length === 1 && most > 0 && [...alone.values()].flat().every(isNth);
  const isTold = (name: string) =>
    (alone.get(name) ?? []).some(({ label }) => label !== undefined && isCalled([], name, label));
  // What is said in one place is about one thing.
  const isFacts =
    inRows.length === 0 &&
    !isOneOfThose &&
    (beside.isOne ||
      names.length === 1 ||
      together.length >= most ||
      most < 2 ||
      names.every(isTold));
  const fitting = isFacts
    ? []
    : elements
        .filter(({ its }) => its.size === most)
        .map(listOf)
        .filter((one) => one !== undefined)
        .filter(({ way, rows }) => !isAlways({ path: way, rows }, beside))
        .toSorted((a, b) => b.worth - a.worth);
  const list = fitting.find((one) => isKnownList(one, beside));

  const fields: Record<string, Path> = {};
  const way = list && shortWay(data, list.way);
  const each = list ? undefined : apart(data, inRows, all, listOf);
  for (const name of Object.keys(seen)) {
    const inRow = list?.fields.get(name);
    const [whole, itsOwn] = each?.get(name) ?? [];
    if (way && inRow) fields[name] = [...way, ...inRow];
    else if (whole && itsOwn) fields[whole] = itsOwn;
    else {
      const best = bestOf(name, alone.get(name) ?? [], { ...beside, parent });
      if (best) fields[name] = shorter(data, best.path);
    }
  }
  const isMissing = (name: string) => !fields[name] && !each?.has(name);
  const missing = Object.keys(seen).filter(isMissing);
  const doubts = (list ? [] : fitting)
    .flatMap((one) => doubtsAbout(one, seen, page))
    .filter(({ name }) => isMissing(name))
    .toSorted((a, b) => b.count - a.count);
  const paths = Object.values(fields);
  if (paths.length === 0) {
    return doubts.length > 0 ? { fields, score: 0, others: [], missing, doubts } : undefined;
  }
  if (!list && beside.other !== undefined) {
    const [now, then] = [without(beside.asked), without(beside.instead)];
    const isSame = (path: Path) =>
      now(textAt(data, path) ?? '') === then(textAt(beside.other, path) ?? '');
    // It says that for everything else too, so it is not the answer.
    if (paths.every(isSame)) return undefined;
  }
  const taken = new Set(paths.map(textOf));
  const others = (
    list && way
      ? pathsIn(list.rows.slice(0, MOST_ROWS)).map((path): Path => [...way, ...path])
      : pathsIn([data])
  )
    .filter((path) => !isWritten(path))
    .map(textOf)
    .filter((path) => !taken.has(path));
  const called = Object.entries(fields).filter(([name, path]) => isCalled(path, name)).length;
  // A page about one thing says it once, and one with a list says it for each.
  const isUsual = (list === undefined) === (beside.isOne ?? false);
  const known = paths.length + called / 10 + (isUsual ? 0.5 : 0);
  return {
    fields,
    score: paths.some(isWritten) ? known * AS_WORDS : known,
    others: others.slice(0, MOST_OTHERS),
    ...{ missing, doubts },
  };
}

/**
 * Things of more than one kind, like a project and a person: each is in a list of its own, and that has a
 * name in the data. It gives what each field is called then, like "people.name", and the way to it.
 */
function apart(
  data: unknown,
  names: string[],
  all: Element[],
  listOf: (one: Element) => Rows | undefined,
): Map<string, [name: string, path: Path]> | undefined {
  const each = new Map<string, [string, Path]>();
  const lists = new Set<string>();
  for (;;) {
    const left = names.filter((name) => !each.has(name));
    if (left.length === 0) return lists.size > 1 ? each : undefined;
    const countIn = ({ its }: Element) => left.filter((name) => its.has(name)).length;
    const [best] = all
      .filter((one) => countIn(one) > 0 && !isWritten(one.path))
      .flatMap((one) => ({ one, count: countIn(one), list: listOf(one) }))
      .toSorted((a, b) => b.count - a.count || (b.list?.worth ?? 0) - (a.list?.worth ?? 0));
    if (!best?.list) return undefined;
    const { way, fields } = best.list;
    const called = String(way.findLast((part) => typeof part === 'string' && !isRough(part)) ?? '');
    // Two that are in the same list are two things of one kind, and no row can say both.
    if (!/^[a-z]\w*$/i.test(called) || lists.has(called)) return undefined;
    lists.add(called);
    // The price of a tea is what its row says, also when some count beside all of it is the same.
    for (const [name, inRow] of fields) {
      if (!each.has(name))
        each.set(name, [`${called}.${name}`, [...shortWay(data, way), ...inRow]]);
    }
  }
}
