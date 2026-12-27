/**
 * The way to something in data: the name of a part, which one of a list, `true` for all of a list, or
 * everything with a name, wherever it is. So "docs[].title" is ['docs', true, 'title'], and
 * "..book.title" is [{ any: 'book' }, 'title'].
 */
export type Path = (string | number | true | { any: string })[];

/** What was found under each name. Null is something that is not there. */
type Row = Record<string, string | null>;
export interface Picked {
  values: Row;
  rows: Row[];
  /** For what is nowhere in the data: what is there instead. */
  missing: Record<string, string>;
}

const NAME = '[^.[\\]\\s](?:[^.[\\]]*[^.[\\]\\s])?';
const PART = new RegExp(`(\\.{0,2})(${NAME})|\\["([^"]+)"\\]|\\[(-?\\d+)?\\]`, 'y');
const IS_NAME = new RegExp(`^${NAME}$`);

/** Reads "docs[].title", "prices[0].amount" or "..book.title". Undefined when it is not like that. */
export function pathOf(text: string): Path | undefined {
  const path: Path = [];
  PART.lastIndex = 0;
  while (PART.lastIndex < text.length) {
    const [all, dots, name, odd, at] = PART.exec(text) ?? [];
    // Only what comes after something has a dot before it.
    if (all === undefined || (name !== undefined && dots?.length === (path.length > 0 ? 0 : 1))) {
      return undefined;
    }
    if (odd !== undefined) path.push(odd);
    else if (name === undefined) path.push(at === undefined ? true : Number(at));
    else path.push(dots === '..' ? { any: name } : name);
  }
  return path.length > 0 ? path : undefined;
}

export const textOf = (path: Path): string =>
  path
    .map((part) => {
      if (part === true) return '[]';
      if (typeof part === 'object') return `..${part.any}`;
      if (typeof part === 'number') return `[${part}]`;
      return IS_NAME.test(part) ? `.${part}` : `["${part}"]`;
    })
    .join('')
    .replace(/^\.(?!\.)/, '');

/** Can lead to many things. */
const isMany = (part: Path[number]) => part === true || typeof part === 'object';
export const isList = (path: Path): boolean => path.some(isMany);

export const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPlain = (value: unknown) => typeof value !== 'object' || value === null;

/** Everything with this name. Not what is inside of another one, like the answers to an answer. */
function named(data: unknown, name: string): unknown[] {
  if (Array.isArray(data)) return data.flatMap((one) => named(one, name));
  if (!isGroup(data)) return [];
  return Object.hasOwn(data, name)
    ? [data[name]]
    : Object.values(data).flatMap((one) => named(one, name));
}

function next(data: unknown, part: Path[number]): unknown[] {
  if (typeof part === 'object') return named(data, part.any);
  if (Array.isArray(data)) {
    if (part === true) return data;
    const one = typeof part === 'number' ? data.at(part) : undefined;
    return one === undefined ? [] : [one];
  }
  return typeof part === 'string' && isGroup(data) && Object.hasOwn(data, part) ? [data[part]] : [];
}

/** Everything that is there. More than one only when the path goes through a list. */
export const allAt = (data: unknown, path: Path): unknown[] =>
  path.reduce<unknown[]>((all, part) => all.flatMap((one) => next(one, part)), [data]);

/** What is there, as one text. Undefined when it is not a value, and null when the data says nothing. */
function valueAt(data: unknown, path: Path): string | null | undefined {
  const there = allAt(data, path);
  // A few names of one book are one value: "Terry Pratchett, Neil Gaiman".
  const all = there.flatMap((one) => (Array.isArray(one) ? one : [one]));
  if (there.length === 0 || !all.every(isPlain)) return undefined;
  const texts = all.filter((one) => one !== null).map((one) => plain(String(one)));
  return texts.length > 0 ? texts.join(', ') : null;
}

const SIGNS: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', '#39': "'" };
/** Without the signs that a page writes in place of others. */
export const unescaped = (text: string) =>
  text.replaceAll(/&(quot|amp|lt|gt|#39);/g, (_, name: string) => SIGNS[name] ?? '');

/** On one line, and without the marks that are only for how it looks. */
export const plain = (text: string) =>
  unescaped(text.replaceAll(/<\/?[a-z][^<>]*>/gi, ' '))
    .replaceAll(/\s+/g, ' ')
    .trim();

const isSame = (a: Path, b: Path) => textOf(a) === textOf(b);

/** How far these go the same way, up to the last list on it. */
function sharedBy([first = [], ...others]: Path[]): number {
  for (let end = first.length; end > 0; end--) {
    const way = first.slice(0, end);
    if (isMany(way.at(-1) ?? '') && others.every((path) => isSame(path.slice(0, end), way))) {
      return end;
    }
  }
  return 0;
}

/**
 * Finds the fields in data. Each thing in a list is a row, and a list inside of it is one value in that
 * row. Lists that lie side by side, like all days and all temperatures, are read side by side.
 */
export function pick(data: unknown, fields: Record<string, Path>): Picked {
  const all = Object.entries(fields);
  const lists = all.filter(([, path]) => isList(path));
  const shared = sharedBy(lists.map(([, path]) => path));
  const columns = lists.map(([name, path]) => {
    const end = shared || path.findIndex(isMany) + 1;
    const cells = allAt(data, path.slice(0, end)).map((one) => valueAt(one, path.slice(end)));
    // An empty list is an answer too.
    const isThere = cells.some((one) => one !== undefined) || isEmpty(data, path.slice(0, end));
    return { name, path, cells, isThere };
  });
  const single = all
    .filter(([, path]) => !isList(path))
    .map(([name, path]) => ({ name, path, value: valueAt(data, path) }));
  const length = Math.max(0, ...columns.map(({ cells }) => cells.length));
  const lost = [
    ...single.filter(({ value }) => value === undefined),
    ...columns.filter(({ isThere }) => !isThere),
  ];
  return {
    values: Object.fromEntries(single.map(({ name, value }) => [name, value ?? null])),
    // Two things can have the same name, and only one of them what we are after.
    rows: Array.from({ length }, (_, at) => at)
      .filter((at) => columns.some(({ cells }) => cells[at] !== undefined))
      .map((at) => Object.fromEntries(columns.map(({ name, cells }) => [name, cells[at] ?? null]))),
    missing: Object.fromEntries(lost.map(({ name, path }) => [name, whyNot(data, path)])),
  };
}

const isEmpty = (data: unknown, path: Path) =>
  path.at(-1) === true &&
  allAt(data, path.slice(0, -1)).some((one) => Array.isArray(one) && one.length === 0);

const MOST_NAMES = 30;
export const short = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}…` : text;

/** What is in there, the way that a path would say it: "title, author_name[], cover". */
export function namesOf(data: Record<string, unknown>): string {
  const names = Object.entries(data).map(
    ([name, value]) => `${short(name, 40)}${Array.isArray(value) ? '[]' : ''}`,
  );
  const more = names.length - MOST_NAMES;
  if (names.length === 0) return 'nothing in it';
  return `${names.slice(0, MOST_NAMES).join(', ')}${more > 0 ? `, and ${more} more` : ''}`;
}

const kindOf = (value: unknown) =>
  typeof value === 'string' ? 'a text' : typeof value === 'number' ? 'a number' : String(value);

/**
 * Why there is nothing there, and what there is. Whoever wrote the path can put it right with this. It
 * says only names, and never a value: that could be a secret.
 */
function whyNot(data: unknown, path: Path): string {
  let here = data;
  for (const [index, part] of path.entries()) {
    const way = textOf(path.slice(0, index));
    const called = way || 'The answer';
    if (typeof part === 'object') {
      const found = named(here, part.any);
      if (found.length === 0) return `Nothing in ${way || 'the answer'} is called ${part.any}.`;
      here = found.find(isGroup) ?? found[0];
    } else if (Array.isArray(here)) {
      if (typeof part === 'string') {
        return `${called} is a list. Write ${way}[].${part}, or ${way}[0].${part} for the first one.`;
      }
      // Take one that has something in it, so that the reason is about what is missing in all of them.
      const one = part === true ? (here.find((one) => !isPlain(one)) ?? here[0]) : here.at(part);
      if (one === undefined) return `${called} has only ${here.length} in it.`;
      here = one;
    } else if (isGroup(here)) {
      if (typeof part !== 'string') return `${called} is not a list. It has ${namesOf(here)}.`;
      if (!Object.hasOwn(here, part)) return `${called} has no ${part}. It has ${namesOf(here)}.`;
      here = here[part];
    } else {
      return `${called} is only ${kindOf(here)}.`;
    }
  }
  const called = textOf(path);
  if (Array.isArray(here)) {
    const first = here.find(isGroup);
    return `${called} is a list of more than values. Its first one has ${first ? namesOf(first) : 'a list in it'}.`;
  }
  return `${called} is more than one value. It has ${isGroup(here) ? namesOf(here) : 'nothing in it'}.`;
}

/** Only the parts of the data that these lead to, in the same shape. The rest need not go anywhere. */
export function partsOf(data: unknown, paths: Path[]): unknown {
  if (paths.some((path) => path.length === 0) || isPlain(data)) return data;
  const under = (is: (part: Path[number] | undefined) => boolean) =>
    paths.filter(([part]) => is(part)).map(([, ...rest]) => rest);
  // What can be anywhere can also be further down.
  const isAnywhere = (part: Path[number] | undefined) => typeof part === 'object';
  const deeper = paths.filter(([part]) => isAnywhere(part));
  if (Array.isArray(data)) {
    return data.map((one, at) => {
      const rest = under((part) => part === true || part === at || part === at - data.length);
      const all = [...rest, ...deeper];
      return all.length > 0 ? partsOf(one, all) : null;
    });
  }
  return Object.fromEntries(
    Object.entries(data as object).flatMap(([name, one]) => {
      const rest = under(
        (part) => part === name || (typeof part === 'object' && part.any === name),
      );
      const more = deeper.filter(
        ([part]) => typeof part === 'object' && !Object.hasOwn(data as object, part.any),
      );
      const all = [...rest, ...(isPlain(one) ? [] : more)];
      if (all.length === 0) return [];
      const kept = partsOf(one, all);
      const isBare = !isPlain(kept) && Object.keys(kept as object).length === 0;
      return rest.length === 0 && isBare ? [] : [[name, kept]];
    }),
  );
}
