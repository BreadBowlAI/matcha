/**
 * The way to something in data: the name of a part, which one of a list, `true` for all of a list, or
 * everything with a name, wherever it is. So "docs[].title" is ['docs', true, 'title'], and
 * "..book.title" is [{ any: 'book' }, 'title']. The only one of a list that says something is
 * "docs[title=Tea].id", or ['docs', { its: ['title'], is: 'Tea' }, 'id']. And { first: 10 } is "[:10]".
 *
 * Many pages have no data, only words. There a CSS selector is the name of a part: "(.gem)[](h3)" is
 * ['(.gem)', true, '(h3)', 0, '@text'], the words in the first h3 of every .gem. "(h3 a)@href" is where
 * the link leads. An element is a group like any other, with its attributes and what is inside of it.
 */
export type Path = Part[];
type Part = string | number | true | { any: string } | { first: number } | Only;
interface Only {
  its: Path;
  is: string;
}

/** What was found under each name. Null is something that is not there. */
type Row = Record<string, string | null>;
export interface Picked {
  values: Row;
  rows: Row[];
  /** Those with a name of their own, like { people: { name: 'users[].name' } }. */
  lists?: Record<string, Row[]>;
  /** For what is nowhere in the data: what is there instead. */
  missing: Record<string, string>;
  /** Those that are more than text in the data. Only a program needs to know: "false" is not false. */
  kinds?: Record<string, Kind>;
}
type Kind = 'number' | 'boolean';

/** With other ones inside of it, like "(li:not(.ad))". */
const CSS = '\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))+\\)';
const NAME = '[^.[\\]\\s(](?:[^.[\\]]*[^.[\\]\\s])?';
const ITS = `(?:${CSS}(?:@[\\w-]+)?|[^[\\]\\s="]+)`;
const ONLY = `\\[(${ITS})=(?:"([^"]+)"|([^"\\]]+))\\]`;
/** An attribute comes right after an element: "(a)@href", or "(a)[]@href" for all of them. */
const ATTRIBUTE = '(?<=[)\\]])@([\\w-]+)';
const PART = new RegExp(
  `(${CSS})|${ATTRIBUTE}|(\\.{0,2})(${NAME})|\\["([^"]+)"\\]|\\[(-?\\d+)?\\]|\\[:([1-9]\\d*)\\]|${ONLY}`,
  'y',
);
const IS_NAME = new RegExp(`^${NAME}$`);
const IS_CSS = new RegExp(`^${CSS}$`);
/** All the words in an element. */
const TEXT = '@text';
/** What is said beside the only number in it: the "Closed" of "2 Closed". "@number" is the 2. */
const WORDS = '@words';

/** Is this what a page's elements are called, and not a name in its data? */
export const isCss = (part: unknown): part is `(${string})` =>
  typeof part === 'string' && part.startsWith('(') && IS_CSS.test(part);
const hasCss = (path: Path) => path.some(isCss);

/**
 * What a page says about a value, and not one itself: what it calls it, and where the link around it leads.
 * "@told" has the ways to what it says by a name, like "License: MIT", and "@data" is where all of it is as data.
 */
export const isNote = (name: unknown): boolean =>
  typeof name === 'string' && ['@called', '@in', '@told', '@data'].includes(name);

/**
 * Reads "docs[].title", "docs[:10].title", "prices[0].amount", "docs[title=Tea].id" or "..book.title". Undefined when it is
 * not like that.
 */
export function pathOf(text: string): Path | undefined {
  const path: Path = [];
  PART.lastIndex = 0;
  while (PART.lastIndex < text.length) {
    const [all, css, attribute, dots, name, odd, at, first, its, quoted, bare] =
      PART.exec(text) ?? [];
    const isElement = hasCss(path);
    // Only what comes after something has a dot before it.
    if (all === undefined || (name !== undefined && dots?.length === (path.length > 0 ? 0 : 1))) {
      return undefined;
    }
    // Data has no elements in it, and in an element there are only others, and what is written on it.
    if (css !== undefined && path.length > 0 && !isElement) return undefined;
    if (isElement ? (name ?? odd) !== undefined : attribute !== undefined) return undefined;
    if (path.at(-1)?.toString().startsWith('@') && isElement) return undefined;
    if (css !== undefined) path.push(css);
    else if (attribute !== undefined) path.push(`@${attribute}`);
    else if (odd !== undefined) path.push(odd);
    else if (first !== undefined) path.push({ first: Number(first) });
    else if (its !== undefined) {
      const isIts = isElement || its.startsWith('(') ? pathInElement(its) : its.split('.');
      path.push({ its: isIts, is: quoted ?? bare ?? '' });
    } else if (name === undefined) path.push(at === undefined ? true : Number(at));
    else path.push(dots === '..' ? { any: name } : name);
  }
  return path.length > 0 ? wholeWay(path) : undefined;
}

/** "(h3)" in short, or "@id". */
const pathInElement = (text: string): Path => {
  const [, css, attribute] = /^(\(.*\))?(@[\w-]+)?$/s.exec(text) ?? [];
  return css || attribute ? wholeWay([...(css ? [css] : []), attribute ?? TEXT]) : [text];
};

/** Which one is meant when nobody says it: the first one, and all the words in it. */
function wholeWay(path: Path): Path {
  if (!hasCss(path)) return path;
  const isWhich = (part: Part | undefined) =>
    part === true || typeof part === 'number' || isFirst(part) || isOnly(part);
  const whole = path.flatMap(
    (part, at): Path => (isCss(part) && !isWhich(path[at + 1]) ? [part, 0] : [part]),
  );
  const last = whole.at(-1);
  return typeof last === 'string' && last.startsWith('@') ? whole : [...whole, TEXT];
}

export const textOf = (path: Path): string =>
  path
    .map((part, at) => {
      if (isCss(part)) return part;
      const isElement = hasCss(path.slice(0, at)) || (at === 0 && String(part).startsWith('@'));
      if (isElement && part === 0 && isCss(path[at - 1])) return '';
      if (isElement && typeof part === 'string') return part === TEXT && at > 0 ? '' : part;
      if (part === true) return '[]';
      if (isOnly(part))
        return `[${textOf(part.its)}=${/\]/.test(part.is) ? `"${part.is}"` : part.is}]`;
      if (isFirst(part)) return `[:${part.first}]`;
      if (typeof part === 'object') return `..${part.any}`;
      if (typeof part === 'number') return `[${part}]`;
      return IS_NAME.test(part) ? `.${part}` : `["${part}"]`;
    })
    .join('')
    .replace(/^\.(?!\.)/, '');

const isOnly = (part: Part | undefined): part is Only => typeof part === 'object' && 'its' in part;
const isAny = (part: Part | undefined): part is { any: string } =>
  typeof part === 'object' && 'any' in part;
const isFirst = (part: Part | undefined): part is { first: number } =>
  typeof part === 'object' && 'first' in part;
/** Can lead to many things. */
const isMany = (part: Part) => part === true || isAny(part) || isFirst(part);
const isList = (path: Path): boolean => path.some(isMany);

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

/** A page says "1 comment", and "2 comments". */
const isOneOf = (wanted: string) => {
  const single = (text: string) => text.toLowerCase().replaceAll(/(?<=\p{L}{2})s(?!\p{L})/gu, '');
  return ({ says }: { says?: string | null | undefined }) => single(says ?? '') === single(wanted);
};

/** Those that say it. Capitals only count when that is what tells them apart. */
function thoseThat(list: unknown[], { its, is }: Only): unknown[] {
  const wanted = plain(is);
  if (wanted === '') return [];
  const said = list.map((one) => ({ one, says: valueAt(one, its) }));
  const exact = said.filter(({ says }) => says === wanted);
  const close = said.filter(({ says }) => says?.toLowerCase() === wanted.toLowerCase());
  const found = [exact, close, its.at(-1) === WORDS ? said.filter(isOneOf(wanted)) : []];
  return (found.find((all) => all.length > 0) ?? []).map(({ one }) => one);
}

function next(data: unknown, part: Part): unknown[] {
  if (isAny(part)) return named(data, part.any);
  if (Array.isArray(data)) {
    if (part === true) return data;
    if (isFirst(part)) return data.slice(0, part.first);
    if (isOnly(part)) {
      // With two of them, either would be a guess.
      const all = thoseThat(data, part);
      return all.length === 1 ? all : [];
    }
    const one = typeof part === 'number' ? data.at(part) : undefined;
    return one === undefined ? [] : [one];
  }
  if (typeof part !== 'string' || !isGroup(data)) return [];
  if (Object.hasOwn(data, part)) return [data[part]];
  // What only a name leads to is kept apart, so that nobody takes it for a list.
  const [told] = isCss(part) && Array.isArray(data['@told']) ? data['@told'] : [];
  return isGroup(told) && Object.hasOwn(told, part) ? [told[part]] : [];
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

/** What all of these are, as far as they say something. A few of them in one place are one text: "4, 12". */
function kindOfAll(places: unknown[][]): Kind | undefined {
  const said = places.map((all) => (all.length > 1 ? all : all[0])).filter((one) => one != null);
  const [kind, ...others] = new Set(said.map((one) => typeof one));
  return others.length === 0 && (kind === 'number' || kind === 'boolean') ? kind : undefined;
}

const SIGNS: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ' };
/** Without the signs that a page writes in place of others. */
export const unescaped = (text: string) =>
  text.replaceAll(
    /&(?:(quot|amp|lt|gt|nbsp)|#(\d{1,6})|#x([\da-f]{1,5}));/gi,
    (all, name, ten, hex) => {
      if (name) return SIGNS[String(name).toLowerCase()] ?? all;
      const code = ten ? Number(ten) : Number.parseInt(hex, 16);
      return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    },
  );

/** Only for how a few letters look, also in the middle of a word. */
const STYLE = /<\/?(?:em|mark|b|i|strong|u|wbr)(?:\s[^<>]*)?>/gi;

/** On one line, and without the marks that are only for how it looks. */
export const plain = (text: string) =>
  unescaped(text.replaceAll(STYLE, '').replaceAll(/<\/?[a-z][^<>]*>/gi, ' '))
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

type Fields = Record<string, Path>;

/**
 * An answer can have lists of more than one kind, like projects and people. Each has a name then, and its
 * fields begin with that: "people.name". No blank can be called like that, so no other step can use them.
 */
export function groupsIn(fields: Fields): { own: Fields; lists: Map<string, Fields> } {
  const [own, lists]: [Fields, Map<string, Fields>] = [{}, new Map()];
  for (const [whole, path] of Object.entries(fields)) {
    const [list = '', name] = whole.split('.', 2);
    if (name === undefined) own[whole] = path;
    else lists.set(list, { ...lists.get(list), [name]: path });
  }
  return { own, lists };
}

/** The names of the fields that are in a list. The others have only one value. */
export function listsIn(fields: Fields): Set<string> {
  const many = Object.entries(groupsIn(fields).own).filter(([, path]) => isList(path));
  const sure = many.filter(([, path]) => path.some((part) => part === true || isFirst(part)));
  // "..info.title" and "..shop.name" are about two things, so nothing says which goes with which.
  const isApart = sharedBy(many.map(([, path]) => path)) === 0;
  return new Set((isApart ? sure : many).map(([name]) => name));
}

/** Finds the fields in data, and those of each list with a name by themselves. */
export function pick(data: unknown, fields: Fields): Picked {
  const { own, lists } = groupsIn(fields);
  const picked = pickOwn(data, own);
  if (lists.size === 0) return picked;
  const each = [...lists].map(([list, its]) => {
    const { values, rows, missing, kinds = {} } = pickOwn(data, its);
    const isThere = Object.values(values).some((value) => value !== null);
    const facts = listsIn(its).size === 0 && isThere ? [values] : [];
    const all = rows.map((row) => ({ ...values, ...row }));
    const named = <T>(all: Record<string, T>) =>
      Object.fromEntries(Object.entries(all).map(([name, one]) => [`${list}.${name}`, one]));
    return { list, rows: [...facts, ...all], missing: named(missing), kinds: named(kinds) };
  });
  const kinds: Record<string, Kind> = Object.assign(
    { ...picked.kinds },
    ...each.map((one) => one.kinds),
  );
  return {
    ...picked,
    lists: Object.fromEntries(each.map(({ list, rows }) => [list, rows])),
    missing: Object.assign(picked.missing, ...each.map(({ missing }) => missing)),
    ...(Object.keys(kinds).length > 0 && { kinds }),
  };
}

/**
 * Each thing in a list is a row, and a list inside of it is one value in that row. Lists that lie side by
 * side, like all days and all temperatures, are read side by side.
 */
function pickOwn(data: unknown, fields: Fields): Picked {
  const all = Object.entries(fields);
  const inRows = listsIn(fields);
  const lists = all.filter(([name]) => inRows.has(name));
  const shared = sharedBy(lists.map(([, path]) => path));
  const columns = lists.map(([name, path]) => {
    const end = shared || path.findIndex(isMany) + 1;
    const [these, rest] = [allAt(data, path.slice(0, end)), path.slice(end)];
    const cells = these.map((one) => valueAt(one, rest));
    const kind = kindOfAll(these.map((one) => allAt(one, rest)));
    // An empty list is an answer too.
    const isThere = cells.some((one) => one !== undefined) || isEmpty(data, path.slice(0, end));
    return { name, path, cells, isThere, kind };
  });
  const single = all
    .filter(([name]) => !inRows.has(name))
    .map(([name, path]) => ({
      ...{ name, path, value: valueAt(data, path), kind: kindOfAll([allAt(data, path)]) },
    }));
  const length = Math.max(0, ...columns.map(({ cells }) => cells.length));
  const lost = [
    ...single.filter(({ value }) => value === undefined),
    ...columns.filter(({ isThere }) => !isThere),
  ];
  const kinds = [...single, ...columns].flatMap(({ name, kind }) => (kind ? [[name, kind]] : []));
  return {
    values: Object.fromEntries(single.map(({ name, value }) => [name, value ?? null])),
    // Two things can have the same name, and only one of them what we are after.
    rows: Array.from({ length }, (_, at) => at)
      .filter((at) => columns.some(({ cells }) => cells[at] !== undefined))
      .map((at) => Object.fromEntries(columns.map(({ name, cells }) => [name, cells[at] ?? null]))),
    missing: Object.fromEntries(lost.map(({ name, path }) => [name, whyNot(data, path)])),
    ...(kinds.length > 0 && { kinds: Object.fromEntries(kinds) }),
  };
}

const isEmpty = (data: unknown, path: Path) =>
  // Nobody can tell a page that has found nothing from one that is made in another way now.
  !hasCss(path) &&
  (path.at(-1) === true || isFirst(path.at(-1))) &&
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
    if (isCss(part)) {
      const all = isGroup(here) ? here[part] : undefined;
      if (!Array.isArray(all))
        return `The answer is data, and not a page, so ${part} can't be there.`;
      if (all.length === 0) return `Nothing ${way ? `in ${way}` : 'on the page'} is ${part}.`;
      here = all;
    } else if (typeof part === 'string' && hasCss(path.slice(0, index))) {
      return `${called} has no ${part.slice(1)}.`;
    } else if (isAny(part)) {
      const found = named(here, part.any);
      if (found.length === 0) return `Nothing in ${way || 'the answer'} is called ${part.any}.`;
      here = found.find(isGroup) ?? found[0];
    } else if (Array.isArray(here)) {
      if (typeof part === 'string') {
        return `${called} is a list. Write ${way}[].${part}, or ${way}[0].${part} for the first one.`;
      }
      if (isOnly(part)) {
        const [one, ...others] = thoseThat(here, part);
        if (one === undefined || others.length > 0) return whyNotOne(here, part, way);
        here = one;
        continue;
      }
      // Take one that has something in it, so that the reason is about what is missing in all of them.
      const one =
        typeof part === 'number' ? here.at(part) : (here.find((one) => !isPlain(one)) ?? here[0]);
      if (one === undefined) {
        return here.length > 0
          ? `${called} has only ${here.length} in it.`
          : `${called} has nothing in it.`;
      }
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

/** The words that it was looked for with are no secret: whoever reads this has said them. */
function whyNotOne(list: unknown[], { its, is }: Only, way: string): string {
  const name = textOf(its);
  const where = way || 'the answer';
  const said = list.map((one) => valueAt(one, its)).filter((says) => says !== undefined);
  if (list.length === 0) return `There is nothing in ${where}.`;
  if (said.length === 0) {
    const first = list.find(isGroup);
    return `Nothing in ${where} has a ${name}. ${first ? `The first one has ${namesOf(first)}.` : ''}`.trim();
  }
  const { length } = thoseThat(list, { its, is });
  const wanted = JSON.stringify(is);
  if (length > 1)
    return `${length} in ${where} have the ${name} ${wanted}, so it could be any of them.`;
  if (said.some((says) => says?.startsWith('[hidden'))) {
    return `The ${name} is hidden in ${where}, so nothing can be found by it.`;
  }
  return `None of the ${list.length} in ${where} has the ${name} ${wanted}.`;
}

/**
 * Why fields are not there, from the data as it came. `seen` is what is left of it after hiding, and what
 * is hidden can't be found by guessing what it says.
 */
export function whyMissing(
  data: unknown,
  seen: unknown,
  fields: Record<string, Path>,
): Record<string, string> {
  const { missing } = pick(data, fields);
  for (const [name, path] of Object.entries(fields)) {
    const at = path.findIndex((part, at) => {
      if (!isOnly(part) || allAt(seen, path.slice(0, at + 1)).length > 0) return false;
      const list = allAt(data, path.slice(0, at)).flatMap((one) => (Array.isArray(one) ? one : []));
      return list.some((one) => valueAt(one, part.its) !== undefined);
    });
    if (at >= 0) missing[name] = whyNot(seen, path.slice(0, at + 1));
  }
  return missing;
}

/** Only the parts of the data that these lead to, in the same shape. The rest need not go anywhere. */
export function partsOf(data: unknown, paths: Path[]): unknown {
  if (paths.some((path) => path.length === 0) || isPlain(data)) return data;
  const under = (is: (part: Part | undefined) => boolean) =>
    paths.filter(([part]) => is(part)).map(([, ...rest]) => rest);
  // What can be anywhere can also be further down.
  const deeper = paths.filter(([part]) => isAny(part));
  if (Array.isArray(data)) {
    // What tells them apart has to stay, for all of them.
    const onlys = paths.map(([part]) => part).filter(isOnly);
    const those = new Map(onlys.map((part) => [part, thoseThat(data, part)]));
    return data.map((one, at) => {
      const rest = under(
        (part) =>
          part === true ||
          (isFirst(part) && at < part.first) ||
          part === at ||
          part === at - data.length ||
          (isOnly(part) && those.get(part)?.includes(one) === true),
      );
      const all = [...rest, ...onlys.map(({ its }) => its), ...deeper];
      return all.length > 0 ? partsOf(one, all) : null;
    });
  }
  return Object.fromEntries(
    Object.entries(data as object).flatMap(([name, one]) => {
      const rest = under((part) => part === name || (isAny(part) && part.any === name));
      const more = deeper.filter(
        ([part]) => isAny(part) && !Object.hasOwn(data as object, part.any),
      );
      const all = [...rest, ...(isPlain(one) ? [] : more)];
      if (all.length === 0) return [];
      const kept = partsOf(one, all);
      const isBare = !isPlain(kept) && Object.keys(kept as object).length === 0;
      return rest.length === 0 && isBare ? [] : [[name, kept]];
    }),
  );
}
