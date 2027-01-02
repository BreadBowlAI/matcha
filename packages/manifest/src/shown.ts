import { onlyOnes } from './data.ts';
import { isTitle, NAMES, nameFrom, nameInPage } from './elements.ts';
import { allAt, isCss, isGroup, isNote, type Path, pathOf, plain, textOf } from './fields.ts';
import { type PageWords, type Said, timeOf } from './words.ts';

/** The parts of some data that a page shows. */
export interface ShownParts {
  fields: Record<string, Path>;
  /** How much of it the page shows. Of two answers, the page is about the one with more. */
  score: number;
  /** What else is there beside them. */
  others: string[];
  /** What someone saw on the page, and is not in here. */
  missing?: string[];
  /** What is in here, but only as one of many, and nothing says that the others are that too. */
  doubts?: Doubt[];
}

export interface Doubt {
  name: string;
  /** To all of that list. */
  path: Path;
  count: number;
  /** A few of the others in it. */
  others: string[];
}

export interface Beside {
  /** What came back for the same question about something else. What it says too is not the answer. */
  other?: unknown;
  /** What someone asked for. That a site says it again is no news. */
  asked?: string[];
  /** What the other question was about, in the same order. */
  instead?: string[];
  /** The page is about one thing, and not a list of what someone was looking for. */
  isOne?: boolean;
  /** Someone was looking for something, so a list of that is the answer. */
  isSearch?: boolean;
  /** The other question was about another one of the same kind, and not about something that nobody has. */
  isLike?: boolean;
}

/** Without what was asked for: "Results for tea" says as little as "Results for coffee". */
export const without = (asked: string[] = []) => {
  const words = asked.map(literally).filter(Boolean);
  const pattern = new RegExp(words.join('|') || '$^', 'gi');
  return (text: string) => text.replaceAll(pattern, '…');
};

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isDigits = (text: string) => /^\d+$/.test(text);
const isAddress = (value: string) => /^(?:https?:)?\/\//.test(value);
export const bare = (address: string) =>
  address.replace(/^(?:https?:)?\/\/(?:www\.)?/, '').replace(/\/$/, '');

/** Is this one part of the address, or a few of them, like "ada/engine"? */
function isPartOf(address: string, value: string): boolean {
  let whole = address;
  try {
    whole = decodeURIComponent(address);
  } catch {}
  const [before = '', after] = whole.split(value, 2);
  return after !== undefined && /[/?&#=]$/.test(before) && /^(?:[/?&#=]|$)/.test(after);
}

/** Too many are no help, and take time to look through. */
const [MOST_ROWS, MOST_PATHS, MOST_LISTS, MOST_FIELDS, MOST_FACTS] = [40, 300, 40, 8, 12];
export const MOST_OTHERS = 30;
/** With more facts of the same name, each is about something else. */
const MOST_ALIKE = 3;
/** So many of the rows have to show it. A page can leave out a zero, or what is not known. */
const ENOUGH = 0.6;
/** In so many of the rows two parts have to say the same, to be the same thing twice. */
const ALIKE = 0.9;
/** A page always shows what is written in it, so that says less than data that it shows. */
export const AS_WORDS = 0.2;
/** A title has more letters than that, and a name or a number does not. */
const TITLE = 12;
/** So much is a fact worth beside a list, and on a page that is about one thing. */
const [FACT, ABOUT_ONE] = [2, 4];
/** With fewer rows it's no list that is worth telling beside the facts. */
const FEW = 3;
/** Nobody reads that in a row. */
const LONGEST = 2_000;

const isNoValue = (name: unknown) => name === '__typename' || isNote(name);

/** The ways to all values in here, also through lists. */
export function pathsIn(all: unknown[]): Path[] {
  const paths: Path[] = [];
  const walk = (values: unknown[], path: Path): void => {
    if (paths.length >= MOST_PATHS || isNoValue(path.at(-1))) return;
    const lists = values.filter(Array.isArray);
    const usual = isCss(path.at(-1)) ? usualLength(lists) : undefined;
    if (usual === undefined) {
      const inside = lists.flatMap((one) => one.slice(0, 5));
      if (inside.length > 0) walk(inside, [...path, true]);
    } else {
      for (let at = 0; at < usual; at++) {
        walk(
          lists.flatMap((one) => (at < one.length ? [one[at]] : [])),
          [...path, at],
        );
      }
    }
    const groups = values.filter(isGroup);
    for (const name of new Set(groups.flatMap(Object.keys))) {
      walk(
        groups.flatMap((one) => (Object.hasOwn(one, name) ? [one[name]] : [])),
        [...path, name],
      );
    }
    if (values.some((one) => typeof one === 'string' || typeof one === 'number')) paths.push(path);
  };
  walk(all, []);
  return paths;
}

const MOST_BESIDE = 6;
/**
 * When there are always as many of an element, each is something of its own, like the version and the
 * date. When not, like for tags, it is a list.
 */
export function usualLength(lists: unknown[][]): number | undefined {
  const [usual = 0, , ...others] = lists.map(({ length }) => length).toSorted((a, b) => a - b);
  if (others.length === 0) return usual === 1 ? 1 : undefined;
  const most = middle(lists.map(({ length }) => length));
  const same = lists.filter(({ length }) => length === most).length;
  return most <= MOST_BESIDE && same >= lists.length * 0.8 ? most : undefined;
}

/** What is there, as one text, when it is a value or a few of them. */
export function textAt(row: unknown, path: Path): string | undefined {
  const all = allAt(row, path).filter((one) => one !== null && one !== '');
  if (all.length === 0 || all.some((one) => typeof one === 'object')) return undefined;
  const text = all.map((one) => plain(String(one))).join(', ');
  return !text || text.length > LONGEST || /\[(?:hidden|secret)\b/.test(text) ? undefined : text;
}

/** The same text once more, with the words marked that someone looked for. */
const MARKED = /highlight|snippetresult|^hl_/i;
const isMarked = (path: Path) => path.some((part) => typeof part === 'string' && MARKED.test(part));
export const isWritten = (path: Path) => path.some(isCss);
/** Only where it is on the page leads there: "(table:nth-child(3) > tr)". Things move. */
export const isPlaced = ([first]: Path) => isCss(first) && first.includes(':nth-child(');
/** For those who can't see the page. It says all of a row at once, like "Tea of spring, 9 minutes". */
const SPOKEN = /accessib|a11y|^aria(?:[-_]|[A-Z])/i;
const isSpoken = (path: Path) =>
  path.at(-1) === '@alt' || path.some((part) => typeof part === 'string' && SPOKEN.test(part));
const lastName = (path: Path) => String(path.findLast((part) => typeof part === 'string') ?? '');
/** Of two that say the same, the one that a person would take comes first. */
export const oddness = (path: Path, text = '') =>
  path.length +
  // Data says what it is, and a page can look different next week.
  (isWritten(path) ? 15 : 0) +
  (isPlaced(path) ? 15 : 0) +
  (NAMES.test(lastName(path)) ? -10 : 0) +
  (isMarked(path) ? 20 : 0) +
  (isSpoken(path) ? 10 : 0) +
  // A name for programs, like GUEST_FAVORITE.
  (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(text) ? 5 : 0) +
  // A number that stands for a moment, or a count that is written for people.
  ((isDigits(text) && timeOf(text) !== undefined) || /^\d+(?:[ ,.'’\u202f\u00a0]\d{3})+$/.test(text)
    ? 5
    : 0);

export interface List {
  /** With the list itself as the last part. */
  path: Path;
  rows: unknown[];
}

/** How much of a list the page seems to show, before anyone looks closer. */
interface Hint {
  path: Path;
  rows: Set<string>;
  count: number;
}

/**
 * The lists in there that the page could show, the best ones first. One inside of others can be meant by
 * itself, or with all those beside it: the first section, or all sections.
 */
function listsIn(data: unknown, page: PageWords): List[] {
  const hints = new Map<string, Hint>();
  const hint = (path: Path, row: string) => {
    const key = textOf(path);
    const known = hints.get(key) ?? { path, rows: new Set(), count: 0 };
    known.rows.add(row);
    known.count++;
    hints.set(key, known);
  };
  const walk = (value: unknown, path: Path): void => {
    if (Array.isArray(value)) {
      for (const [at, one] of value.slice(0, MOST_ROWS).entries()) walk(one, [...path, at]);
    } else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (!isNote(name)) walk(one, [...path, name]);
      }
    } else if (typeof value === 'string' && value.length > 2 && value.length < LONGEST) {
      if (!page.find(page.said(value))) return;
      const outer = path.findIndex((part) => typeof part === 'number');
      for (const [at, part] of path.entries()) {
        if (typeof part !== 'number') continue;
        hint([...path.slice(0, at), true], String(part));
        if (at === outer) continue;
        const all = path.slice(0, at).map((one) => (typeof one === 'number' ? true : one));
        hint([...all, true], path.slice(0, at + 1).join(' '));
      }
    }
  };
  walk(data, []);
  const guess = ({ rows, count }: Hint) => Math.min(rows.size, 30) * (count / rows.size) ** 2;
  return [...hints.values()]
    .toSorted((a, b) => guess(b) - guess(a))
    .slice(0, MOST_LISTS)
    .map(({ path }) => ({ path, rows: allAt(data, path) }));
}

/** Is most of it there for the other question too? Then it is a menu, and not the answer. */
export function isAlways({ path, rows }: List, { other, asked, instead }: Beside): boolean {
  if (other === undefined) return false;
  const [now, then] = [without(asked), without(instead)];
  const there = new Set(allAt(other, path).map((row) => then(JSON.stringify(row))));
  return rows.filter((row) => there.has(now(JSON.stringify(row)))).length * 2 >= rows.length;
}

interface Column {
  path: Path;
  cells: (Said | undefined)[];
}
interface Place {
  row: number;
  at: number;
  size: number;
}

/** Where the page says these, one after the other. */
function inOrder(page: PageWords, cells: Column['cells']): Place[] {
  const places: Place[] = [];
  let from = 0;
  for (const [row, cell] of cells.entries()) {
    if (!cell || cell.text.length < 2 || !/\p{L}/u.test(cell.text)) continue;
    const found = page.find(cell, from);
    if (!found) continue;
    places.push({ row, ...found });
    from = found.at + found.size;
  }
  return places;
}

interface Taken extends Column {
  /** Where the page says it, for each row that does. */
  places: Map<number, Omit<Place, 'row'>>;
  /** How far behind the start of its row that is. */
  offset: number;
}

export const middle = (list: number[]) =>
  list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

/** In most rows the page says it only as a part of the other one, like the "ada" in "ada/engine". */
const isInside = (one: Taken, other: Taken) => {
  const all = [...one.places];
  const inside = all.filter(([row, { at, size }]) => {
    const around = other.places.get(row);
    return around && size < around.size && at >= around.at && at + size <= around.at + around.size;
  });
  return inside.length >= all.length * ENOUGH;
};

const isRepeated = ({ cells }: Column, other: Column) => {
  const both = cells.flatMap((cell, row) => {
    const beside = other.cells[row];
    return cell && beside ? [cell.key === beside.key] : [];
  });
  const [all, same] = [cells.filter((cell) => cell).length, both.filter((one) => one).length];
  return same > 0 && same >= both.length * ALIKE && both.length >= all * ALIKE;
};

interface Shown {
  way: Path;
  rows: unknown[];
  paths: Path[];
  names: string[];
  /** All that its rows have, also what the page doesn't show. */
  columns: Column[];
  /** How many of its rows the page shows. */
  count: number;
  /** Where on the page it is. */
  place: number;
  score: number;
}

/** The parts of a list that the page shows, when the page shows that list. */
function shownOf({ path: way, rows: all }: List, page: PageWords): Shown | undefined {
  const rows = all.slice(0, MOST_ROWS);
  const columns = pathsIn(rows).map((path): Column => {
    const cells = rows.map((row) => {
      const text = textAt(row, path);
      return text === undefined ? undefined : page.said(text);
    });
    return { path, cells };
  });
  const isSame = ({ cells }: Column) => {
    const keys = cells.flatMap((cell) => cell?.key ?? []);
    return keys.length > 2 && new Set(keys).size === 1;
  };
  const oddnessOf = ({ path, cells }: Column) =>
    oddness(path, cells.find((cell) => cell !== undefined)?.text);
  const telling = columns
    .filter((column) => !isSame(column))
    .toSorted((a, b) => oddnessOf(a) - oddnessOf(b));
  // What says something else for the most rows tells where on the page each row begins.
  let [lead, starts, most]: [Column | undefined, Place[], number] = [undefined, [], 0];
  for (const column of telling) {
    const found = inOrder(page, column.cells);
    const unlike = new Set(found.map(({ row }) => column.cells[row]?.key)).size;
    if (unlike > most) [lead, starts, most] = [column, found, unlike];
  }
  if (!lead || starts.length < Math.min(2, rows.length)) return undefined;

  const sizes = starts.slice(1).map(({ at }, index) => at - (starts[index]?.at ?? 0));
  const usual = middle(sizes) || 60;
  const parts = starts.map(({ row, at }, index) => {
    const before = starts[index - 1];
    return {
      ...{ row, at },
      from: before ? before.at + before.size : Math.max(0, at - usual),
      end: starts[index + 1]?.at ?? at + Math.max(20, Math.ceil(usual * 1.5)),
    };
  });

  const taken: Taken[] = [];
  for (const column of [lead, ...telling.filter((one) => one !== lead)]) {
    const there = parts.filter(({ row }) => column.cells[row]);
    if (there.length < Math.max(1, starts.length * 0.3)) continue;
    const placesIn = (isBefore: boolean): Taken['places'] => {
      const found = there.flatMap(({ row, at, from, end }): [number, Omit<Place, 'row'>][] => {
        const cell = column.cells[row];
        // Something short that is before the row can also be the end of the one before it.
        if (!cell || (isBefore && cell.text.length < 3)) return [];
        const [start, stop] = isBefore ? [from, at] : [at, end];
        if (!isAddress(cell.text)) {
          const place = page.find(cell, start, stop);
          return place ? [[row, place]] : [];
        }
        const link = page.links.find(
          (one) => one.at >= start && one.at <= stop && bare(one.to) === bare(cell.text),
        );
        return link ? [[row, { at: link.at, size: 0 }]] : [];
      });
      return new Map(found);
    };
    const [after, before] = [placesIn(false), placesIn(true)];
    const places = before.size > after.size ? before : after;
    if (places.size < Math.max(1, there.length * ENOUGH)) continue;
    if (taken.some((one) => isRepeated(column, one))) continue;
    const offsets = parts.flatMap(({ row, at }) => {
      const place = places.get(row);
      return place ? [place.at - at] : [];
    });
    taken.push({ ...column, places, offset: middle(offsets) });
  }
  const isLink = ({ path }: Taken) => path.at(-1) === '@href';
  const isAgain = ({ path }: Taken) =>
    isMarked(path) &&
    taken.some((one) => !isMarked(one.path) && lastName(one.path) === lastName(path));
  const whole = taken.filter(
    (one) =>
      !isAgain(one) &&
      !taken.some((other) => {
        if (other === one || isLink(one) || isSpoken(other.path)) return false;
        // What a picture shows is mostly in the words beside it too.
        return isInside(one, other) || (isSpoken(one.path) && isInside(other, one));
      }),
  );
  // On a page everything is a link. The one that matters is where the row is about.
  const lettersOf = ({ cells }: Column) => middle(cells.flatMap((cell) => cell?.text.length ?? []));
  /** A page says which link the words are in. */
  const isIn = (one: Taken, link: Taken) => {
    const on = [...link.places.keys()].filter((row) =>
      allAt(rows[row], [...one.path.slice(0, -1), '@in']).includes(textAt(rows[row], link.path)),
    );
    return !isLink(one) && on.length >= link.places.size * ENOUGH;
  };
  /** In data they are right before the address that it leads to. */
  const wordsOf = (link: Taken) =>
    whole.find((one) => isIn(one, link)) ??
    whole.find((one) => {
      const on = [...link.places].filter(([row, { at }]) => {
        const words = one.places.get(row);
        return words && !isLink(one) && words.at + words.size === at;
      });
      return on.length >= link.places.size * ENOUGH;
    });
  const wordsOn = (link: Taken) => {
    const words = wordsOf(link);
    return words ? lettersOf(words) : 0;
  };
  /** One without words lies over all of a row, or over its picture. */
  const isBare = (link: Taken) => isWritten(link.path) && !wordsOf(link);
  const isOnLead = (link: Taken) => (wordsOf(link)?.path === lead.path ? 2 : Number(isBare(link)));
  const links = whole
    .filter(isLink)
    .toSorted(
      (a, b) =>
        isOnLead(b) - isOnLead(a) ||
        wordsOn(b) - wordsOn(a) ||
        Math.abs(a.offset) - Math.abs(b.offset),
    );
  // What says something else in each row tells more than what is always the same.
  const worth = ({ cells, places }: Taken) => {
    const keys = [...places.keys()].map((row) => cells[row]?.key);
    return (new Set(keys).size / Math.max(1, keys.length)) * (places.size / starts.length);
  };
  const best = whole
    .filter((one) => !isLink(one) || one === links[0])
    .toSorted(
      (a, b) => Number(b.path === lead.path) - Number(a.path === lead.path) || worth(b) - worth(a),
    )
    .slice(0, MOST_FIELDS)
    .toSorted((a, b) => a.offset - b.offset);
  const [link] = links;
  const isInWords = ({ cells }: Column) => /\p{L}/u.test(cells.find((cell) => cell)?.text ?? '');
  const titles = best.filter(
    ({ path, places }) => isTitle(path) && places.size >= starts.length * ENOUGH,
  );
  const about = [
    titles.find((one) => link && isIn(one, link)),
    titles[0],
    link && wordsOf(link),
    best.find((one) => one.path === lead.path),
    ...best.filter((one) => !isLink(one)),
  ].find((one) => one && isInWords(one));
  // First what a row is about, and then as on the page.
  const isFirst = (one: Taken) => Number(isWritten(way) && one === about);
  const fields = best.toSorted((a, b) => isFirst(b) - isFirst(a));

  // What the link of a row leads to is what the next question needs.
  const leadsBy = ({ cells }: Column) => {
    const there = parts.filter(({ row }) => (cells[row]?.text.length ?? 0) > 1);
    const linked = there.filter(({ row, from, end }) => {
      const near = page.links.filter(({ at }) => at >= from && at <= end);
      return near.some(({ to }) => isPartOf(to, cells[row]?.text ?? ''));
    });
    return linked.length >= Math.max(1, starts.length * ENOUGH);
  };
  const isTaken = ({ path }: Column) => fields.some((one) => one.path === path);
  const isLed = telling.some((column) => isTaken(column) && leadsBy(column));
  const id =
    isLed || links.length > 0
      ? undefined
      : telling.find((column) => !isTaken(column) && leadsBy(column));
  const paths = [...fields.map(({ path }) => path), ...(id ? [id.path] : [])];
  // A list of one is only a few facts. And what has a title says more than its small print.
  const letters = Math.max(0, ...fields.filter((one) => !isLink(one)).map(lettersOf));
  // What someone looked for covers most of the page. A menu beside it, or its filters, are in a corner.
  const ats = starts.map(({ at }) => at);
  const seen = (Math.max(...ats) - Math.min(...ats) + usual) * (all.length / rows.length);
  const cover = Math.min(1, (2 * seen) / Math.max(1, page.sizeAround(middle(ats))));
  const full = Math.min(starts.length, 30) * paths.length ** 2 * (letters > TITLE ? 2 : 1) * cover;
  const score = rows.length === 1 ? paths.length : full;
  const names = isWritten(way)
    ? fields.map((one) => calledAt(rows, one.path) ?? nameFor(one, one === about))
    : [];
  return {
    ...{ way, rows, paths, names, columns },
    ...{ count: starts.length, place: middle(ats) },
    score: isWritten(way) ? score * AS_WORDS : score,
  };
}

/** What the page calls it, when it does. */
function calledAt(rows: unknown[], path: Path): string | undefined {
  if (path.at(-1) === '@href') return undefined;
  const label = rows
    .flatMap((row) => allAt(row, [...path.slice(0, -1), '@called']))
    .find((one) => typeof one === 'string');
  return label === undefined ? undefined : nameFrom(label);
}

/** Rows that say what they are about, like "License | MIT". What they say is a fact, and no list. */
export function labelledIn(data: unknown, beside: Beside = {}): { path: Path; label: string }[] {
  if (!isGroup(data)) return [];
  const told = toldIn(data, beside);
  const inTables = Object.entries(data).flatMap(([kind, rows]) => {
    if (!isCss(kind) || !Array.isArray(rows) || rows.length < 2) return [];
    const paths = pathsIn(rows).filter((path) => path.length === 3 && path.at(-1) !== '@href');
    const tagged = (tag: RegExp) => paths.filter(([css]) => tag.test(String(css)));
    const [[its], [value]] = [tagged(/(?:^\(|> )th\b[^ ]*\)$/), tagged(/(?:^\(|> )td\b[^ ]*\)$/)];
    if (!its || !value) return [];
    const labels = rows.map((row) => textAt(row, its) ?? '');
    return labels.flatMap((is) => {
      const isOnly = labels.filter((one) => one === is).length === 1;
      if (!isOnly || !nameFrom(is) || /["\]{}]/.test(is)) return [];
      return [{ path: [kind, { its, is }, ...value], label: is }];
    });
  });
  return [...told, ...inTables];
}

/**
 * What a page says by a name, like "License: MIT". On a page that is not about one thing, that name can also
 * be what someone was looking for, and then the other question has nothing that is called that.
 */
function toldIn(data: Record<string, unknown>, { asked = [], isOne, other }: Beside) {
  return namedIn(data, '@ways').filter(({ path, label }) => {
    const isAbout = asked.some((text) => label.toLowerCase().includes(text.toLowerCase()));
    return !isAbout && (isOne || textAt(other, path) !== undefined);
  });
}

/** The ways to what a page says by a name. */
export const namesIn = (data: Record<string, unknown>) => namedIn(data, '@ways');

function namedIn(data: Record<string, unknown>, kind: string): { path: Path; label: string }[] {
  const [told] = Array.isArray(data['@told']) ? data['@told'] : [];
  const ways: unknown = isGroup(told) ? told[kind] : [];
  return (Array.isArray(ways) ? ways : []).flatMap((one: Record<string, string>) => {
    const [path, label = ''] = [pathOf(one['@way'] ?? ''), one['@called']];
    return path && textAt(data, path) !== undefined ? [{ path, label }] : [];
  });
}

/** The numbers of a page that have their name beside them, like "2 Closed". */
export const countedIn = (data: unknown): { path: Path; label: string }[] =>
  isGroup(data) ? namedIn(data, '@counted') : [];

/** A value that is by itself, and that a page does not say by chance. */
const isTelling = (text: string) =>
  isDigits(text) ? text.length > 1 : text.length > 3 && /[\p{L}\d]/u.test(text);

/** The ways to what is in a list only because the page is made of blocks, each of its own kind. */
function inBlocks(data: unknown, page: PageWords): Path[] {
  const onlyOne = onlyOnes(data);
  const paths: Path[] = [];
  const walk = (value: unknown, path: Path): void => {
    if (Array.isArray(value)) for (const [at, one] of value.entries()) walk(one, [...path, at]);
    else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (!isCss(name) && !isNote(name)) walk(one, [...path, name]);
      }
    } else if (typeof value === 'string' || typeof value === 'number') {
      const text = plain(String(value));
      const isIn = path.some((part) => typeof part === 'number') && isTelling(text);
      const only = isIn && page.find(page.said(text)) ? onlyOne(path) : undefined;
      if (only) paths.push(only);
    }
  };
  walk(data, []);
  return paths;
}

/** What the site calls it: "total" for total.value. */
const nameOf = (path: Path) =>
  String(path.findLast((part) => typeof part === 'string' && !isRough(part)) ?? lastName(path));

/** What the page shows of all that is in no list. */
function singlesOf(data: unknown, page: PageWords, beside: Beside) {
  const { other, asked = [], instead, isOne, isLike } = beside;
  const [now, then] = [without(asked), without(instead)];
  const known = new Set(asked.map((one) => page.said(one).key));
  /** Where the page is, and the front page of the site. */
  const here = [page.url ?? '', URL.parse('/', page.url)?.href ?? ''].map(bare);
  const isHere = (text: string) =>
    /^\/|^https?:/.test(text) && here.includes(bare(URL.parse(text, page.url)?.href ?? text));
  const alone = [
    ...pathsIn([data]).filter((path) => !path.includes(true)),
    ...(isOne ? inBlocks(data, page) : []),
  ].map((path) => ({ path, label: undefined }));
  const found = [...labelledIn(data, beside), ...alone].flatMap(({ path, label }) => {
    const text = textAt(data, path);
    if (text === undefined || isHere(text)) return [];
    // "MIT" can be there by chance, and "License: MIT" can not.
    const called = isWritten(path) ? '' : nameOf(path).replaceAll('_', ' ');
    if (!isTelling(text) && !(called && page.find(page.said(`${called} ${text}`)))) return [];
    const said = page.said(text);
    if (known.has(said.key)) return [];
    const there = textAt(other, path);
    if (other !== undefined && then(there ?? '') === now(text)) return [];
    // A page of the same kind does not have it, so it is only about this one.
    if (isLike && isWritten(path) && there === undefined) return [];
    const place = isAddress(text)
      ? page.links.find(({ to }) => bare(to) === bare(text))
      : page.find(said);
    return place ? [{ path, text, label, at: place.at, key: said.key }] : [];
  });
  // The date of each file is a list too, only written another way.
  const alike = Map.groupBy(found, ({ path }) => (isWritten(path) ? path : nameOf(path)));
  return found
    .filter(({ path }) => (alike.get(nameOf(path))?.length ?? 0) <= MOST_ALIKE)
    .toSorted((a, b) => oddness(a.path, a.text) - oddness(b.path, b.text))
    .filter(({ key }) => !known.has(key) && known.add(key));
}

/** Without the way to a list deep inside, when its name is enough to find it. */
export function shortWay(data: unknown, way: Path): Path {
  const says = (path: Path) => JSON.stringify(allAt(data, path));
  const isSame = (path: Path) => says(path) === says(way);
  const name = way.at(-2);
  const short: Path = [{ any: String(name) }, true];
  if (way.length >= 5 && typeof name === 'string' && isSame(short)) return short;
  // Only one of the blocks that a page is made of has a list like that. Another time it is not the first.
  const isBlock = (part: unknown, at: number) => typeof part === 'number' && !isCss(way[at - 1]);
  const inBlocks = way.map((part, at) => (isBlock(part, at) ? true : part));
  return way.some(isBlock) && isSame(inBlocks) ? inBlocks : way;
}

const nameFor = ({ path, cells }: Column, isLead: boolean) => {
  const texts = cells.flatMap((cell) => cell?.text ?? []);
  return nameInPage(path, texts, isLead);
};

const COUNTS = /count|total|hits|found|results|matches|size|^n(?:um|br?)?(?:_|[A-Z])/i;
const ROUGH =
  /^(?:(?:simple|plain|raw)?_?text|label|content|value|html|raw|rendered|plain|string|runs|spans?|parts|accessibility(?:data)?|nodes?|edges|data|attributes|props)$/i;
/** It only says how a value is written down there, like the "simpleText" in "title.simpleText". */
export const isRough = (name: string): boolean => ROUGH.test(name);

/** Names for them, in the site's own words. What was asked for is another word next time. */
function named(
  paths: Path[],
  given: (string | undefined)[] = [],
  asked: string[] = [],
): Record<string, Path> {
  const fields: Record<string, Path> = {};
  for (const [at, path] of paths.entries()) {
    const parts = (given[at] ? [given[at]] : path)
      .flatMap((part) => (typeof part === 'object' && 'any' in part ? part.any : part))
      .filter((part) => typeof part === 'string')
      .filter((part) => !asked.some((one) => one.toLowerCase() === part.toLowerCase()));
    const telling = parts.filter((part) => !isRough(part));
    const names = (telling.length > 0 ? telling : parts)
      .map((name) => name.replaceAll(/\W+/g, '_').replaceAll(/^_+|_+$/g, ''))
      .filter((name) => /^[a-z]\w*$/i.test(name));
    let name = names.at(-1) ?? 'value';
    for (let more = names.length - 2; Object.hasOwn(fields, name) && more >= 0; more--) {
      name = `${names[more]}_${name}`;
    }
    for (let count = 2; Object.hasOwn(fields, name); count++) {
      name = `${name.replace(/_\d+$/, '')}_${count}`;
    }
    fields[name] = path;
  }
  return fields;
}

/** Not a table of facts, and not some pieces of a text either, which nobody could give a name. */
function isClear({ way, rows, names }: Shown): boolean {
  if (!isWritten(way)) return true;
  const isNamed = names.filter((name) => !/^text(?:_\d+)?$/.test(name)).length * 2 > names.length;
  return names.length > 1 && isNamed && labelledIn({ [String(way[0])]: rows }).length === 0;
}

const MOST_KINDS = 8;
/** What says much less than the best one is a filter beside it, and not another kind. */
const MUCH_LESS = 1 / 8;

/**
 * The lists of other kinds in the same answer, like the people beside the projects: each is in the same
 * place, only called something else, and the page shows it too. It gives where those names are in the way.
 */
function kindsBeside(best: Shown, all: Shown[]): { at: number; kinds: Shown[] } | undefined {
  const unlike = ({ way }: Shown) =>
    way.length === best.way.length
      ? way.flatMap((part, at) => (textOf([part]) === textOf([best.way[at] ?? '']) ? [] : at))
      : [];
  const isName = (part: unknown) =>
    typeof part === 'string' && /^[a-z]\w*$/i.test(part) && !isRough(part);
  const textsOf = ({ paths }: Shown, row: unknown) => paths.map((path) => textAt(row, path) ?? '');
  const lettersOf = (one: Shown) => one.rows.flatMap((row) => textsOf(one, row)).join('').length;
  const near = all.filter((one) => {
    const [at = 0, ...more] = unlike(one);
    if (isWritten(one.way) || more.length > 0) return false;
    // It can show the first few of each, and then say how many there are.
    const isShown = one.count >= Math.min(FEW, one.rows.length * ENOUGH);
    const isNamed = isName(one.way[at]) && isName(best.way[at]);
    return isNamed && isShown && lettersOf(one) >= lettersOf(best) * MUCH_LESS;
  });
  const at = Math.max(...near.map((one) => unlike(one)[0] ?? 0));
  const said = new Set<string>();
  const isNew = (one: Shown) => {
    const rows = one.rows.map((row) => textsOf(one, row));
    // The best of all are often there a second time, in a list of their own.
    const again = rows.filter((texts) => texts.every((text) => said.has(text)));
    for (const text of rows.flat()) said.add(text);
    return again.length * 2 < rows.length;
  };
  isNew(best);
  const others = near.filter((one) => unlike(one)[0] === at && isNew(one)).slice(0, MOST_KINDS - 1);
  const kinds = [best, ...others].toSorted((a, b) => a.place - b.place);
  return others.length > 0 ? { at, kinds } : undefined;
}

/** A list, with the ways to its parts from the start of the data. */
function listFields(data: unknown, { way: whole, paths, names, columns }: Shown) {
  const way = shortWay(data, whole);
  const taken = new Set(paths.map(textOf));
  const more = columns.filter(({ path }) => !isWritten([...whole, ...path]));
  return {
    paths: paths.map((path): Path => [...way, ...path]),
    names: paths.map((_, at) => names[at]),
    others: more.map(({ path }) => textOf(path)).filter((path) => !taken.has(path)),
  };
}

/**
 * The parts of some data that a page shows, and nothing else: that is what someone went there for. It
 * says how to find them in the next answer too. Undefined when the page is about something else.
 */
export function shownIn(
  data: unknown,
  page: PageWords,
  beside: Beside = {},
): ShownParts | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  // A page has a lot of words around what matters. Without another one like it nobody can tell them apart.
  const isUnsure = 'other' in beside && beside.other === undefined;
  const singles = singlesOf(data, page, beside).filter(({ path }) => !isUnsure || !isWritten(path));
  const lists = listsIn(data, page)
    .filter((list) => !isAlways(list, beside) && !(isUnsure && isWritten(list.path)))
    .flatMap((list) => shownOf(list, page) ?? [])
    .filter((list) => !beside.isOne || isClear(list))
    .toSorted((a, b) => b.score - a.score || a.way.length - b.way.length);
  const [best] = lists;
  const isList = best !== undefined && !beside.isOne && best.score >= singles.length * FACT;
  // What is about one thing has facts, and often a list too, like the versions of a package.
  const isBeside = beside.isOne && best && (singles.length === 0 || best.count >= FEW);
  const list = isList || isBeside ? listFields(data, best) : { paths: [], names: [], others: [] };
  // Only what is not there for nonsense is an answer. The other lists beside it can be menus.
  const several =
    isList && beside.other !== undefined && !isWritten(best.way)
      ? kindsBeside(best, lists)
      : undefined;
  // How many there are of it all is good to know, also beside a list.
  const count = singles
    .filter(({ path, text }) => isDigits(text) && (isWritten(path) || COUNTS.test(nameOf(path))))
    .slice(0, several?.kinds.length ?? 1);
  const isAbove = ({ at }: { at: number }) => Number(at < page.start);
  const byPlace = singles.toSorted((a, b) => isAbove(a) - isAbove(b) || a.at - b.at);
  const facts = (isList ? count : byPlace).slice(0, isBeside ? MOST_FIELDS : MOST_FACTS);
  const paths = [...facts.map(({ path }) => path), ...list.paths];
  if (paths.length === 0) return undefined;
  const names = facts.map(({ path, text, label }) => {
    if (!isWritten(path)) return undefined;
    return (label && nameFrom(label)) ?? calledAt([data], path) ?? nameInPage(path, [text]);
  });
  const ways = pathsIn([data]).filter((path) => !isWritten(path));
  const others = isList || isBeside ? list.others : ways.map(textOf);
  const taken = new Set(paths.map(textOf));
  const inKinds = several?.kinds.flatMap((one) => {
    const its = Object.entries(named(listFields(data, one).paths));
    return its.map(([name, path]) => [`${String(one.way[several.at])}.${name}`, path] as const);
  });
  const known = singles.map(({ path }) => (isWritten(path) ? 0.5 : 1)).reduce((a, b) => a + b, 0);
  const inFacts = beside.isOne ? known * ABOUT_ONE + (best?.score ?? 0) / 10 : known;
  return {
    fields: inKinds
      ? { ...named(facts.map(({ path }) => path)), ...Object.fromEntries(inKinds) }
      : named(paths, [...names, ...list.names], beside.asked),
    score: isList ? best.score : inFacts,
    others: others.filter((path) => !taken.has(path)).slice(0, MOST_OTHERS),
  };
}
