import { copiedIn, type Field, isOfOne, isOtherNow } from './copies.ts';
import {
  allAt,
  isCss,
  isGroup,
  isNote,
  type Path,
  type Picked,
  pick,
  plain,
  textOf,
} from './fields.ts';
import { joinedIn } from './joins.ts';
import { type Seen, sayer, seenIn } from './seen.ts';
import {
  type Asking,
  addressOf,
  calledAt,
  isLent,
  isNumber,
  isRest,
  type Leaf,
  namesAlong,
  type Sending,
  type Sent,
  withAlong,
} from './sending.ts';
import { filled } from './shortcuts.ts';
import { type Beside, type Doubt, type ShownParts, shownIn } from './shown.ts';
import type { PageWords } from './words.ts';

/** Something that a page asked or sent, as the step that does the same, and what came back. */
export interface Once {
  /** Like r12. */
  request: string;
  step: Asking | Sending;
  data?: unknown;
  /** After how many things that someone did in the tab. */
  turn?: number;
  /** The address of the page that made it. */
  from?: string;
}

/** Steps for a shortcut, worked out from what a page did when someone used it. */
export interface WayFound {
  requests: string[];
  steps: (Asking | Sending)[];
  /** How much of what came back the page shows. For something that was sent it is nothing. */
  score: number;
  /** What else is there, beside what the page shows. */
  others: string[];
  /** What the last one said on the page, to see if it says the same again. */
  sample: Pick<Picked, 'values' | 'rows'>;
}

export interface WaysFound {
  /** The best one first. */
  ways: WayFound[];
  /** Why it is not sure about some value, in words. */
  unclear: string[];
  /** Questions with all of the values in them, but the page shows nothing of the data that came back. */
  silent: string[];
  /**
   * What was sent along as it was, and belongs to that one thing. `isLeftOut` says that the way is without it.
   * Otherwise `way` has it all: something new that someone makes can be just like that each time.
   */
  copied: { request: string; names: string[]; isLeftOut: boolean; way?: WayFound }[];
  /**
   * When nothing has all of the values: what was sent last with some of them in it, and what else that had, like
   * "priority=4". What the site had said of that thing before is not in there.
   */
  near?: { request: string; has: string[]; lacks: string[]; sent: string[] } | undefined;
  /** Another one of the same kind that the page leads to, to see if it works for that one too. */
  another?: Record<string, string> | undefined;
}

/** Marks a blank while it is put in, so that nothing in a text can be taken for one. */
const [OPEN, CLOSE] = ['\u{E000}', '\u{E001}'];
const MARKED = new RegExp(`${OPEN}(\\w+)${CLOSE}`, 'g');
const mark = (name: string) => OPEN + name + CLOSE;
const written = (text: string) => text.replaceAll(MARKED, '{$1}');
const isOnly = (text: string) => new RegExp(`^${OPEN}\\w+${CLOSE}$`).test(text);

const small = (text: string) => plain(text).toLowerCase();
/** What data calls the number of the thing itself, and not of another one that it belongs to. */
const ITS_NUMBER = /^_?(?:id|iid|number)$/i;
/** "1" or "en" can be there for any reason. */
const isShort = (value: string) => value.length < 3;
/** Code, or data in a way of its own. Another value in there could change what it means. */
const isCode = (text: string) => /["'{}()[\]\\]/.test(text) || text.length > 300;
/** Like the ids of all that was found: the page made that of an answer, and nobody typed it. */
const isMade = (text: string) => !/[,;|]\s/.test(text) && text.split(/[,;|]/).length > 3;

/** One value in what was sent, and what the site calls it there. */
interface Spot {
  called: string;
  text: string;
  /** In the address of the page that the rest of a form is from. */
  isRest?: boolean;
}

/** What kind of data an address gives, like the end of "tea.json". It is no part of what is asked for. */
const KIND = /\.(?:json|html?|xml|csv|txt|md|rss|atom|php|aspx?)$/i;

/** The same step, with something else for each value in it. Undefined leaves it as it is. */
function withValues(
  step: Asking | Sending,
  put: (spot: Spot) => string | undefined,
  /** What someone typed. */
  asked: string[] = [],
): Asking | Sending {
  const next = withAlong(step, (leaf: Leaf, way): Sent => {
    const isCounted = typeof leaf === 'object' && leaf !== null && 'number' in leaf;
    if (typeof leaf === 'object' && leaf !== null && 'page' in leaf) {
      if (isRest(way)) {
        return { page: inAddress(leaf.page, (spot) => put({ ...spot, isRest: true })) };
      }
      // What a page lends does not depend on what someone was looking for there.
      const [page = '', search] = leaf.page.split('?');
      const isAsked = search !== undefined && asked.some((one) => says(search, one));
      return isAsked ? { page } : leaf;
    }
    if (typeof leaf !== 'string' && typeof leaf !== 'number' && !isCounted) return leaf;
    const text = isCounted ? leaf.number : String(leaf);
    const called = calledAt(step.body, way);
    const changed = called === undefined ? undefined : put({ called, text });
    if (changed === undefined) return leaf;
    if (typeof leaf === 'string') return changed;
    // A number stays a number.
    return isOnly(changed) ? { number: changed } : leaf;
  });
  return { ...next, address: inAddress(step.address, put) };
}

/** An address with something else for each part of it. */
function inAddress(whole: string, put: (spot: Spot) => string | undefined): string {
  const [, path = '', query, place = ''] = /^([^?#]*)(?:\?([^#]*))?(.*)$/s.exec(whole) ?? [];
  const [, host = '', ways = ''] = /^(https?:\/\/[^/]*)?(.*)$/s.exec(path) ?? [];
  const inPath = ways.split('/').map((part) => {
    const [kind = ''] = KIND.exec(part) ?? [];
    const changed =
      part && put({ called: '', text: decoded(part.slice(0, -kind.length || undefined)) });
    return changed ? encoded(changed) + kind : part;
  });
  const inQuery = query?.split('&').map((pair) => {
    const at = pair.indexOf('=');
    if (at < 0) return pair;
    const text = decoded(pair.slice(at + 1).replaceAll('+', ' '));
    const changed = text && put({ called: decoded(pair.slice(0, at)), text });
    return changed ? `${pair.slice(0, at)}=${encoded(changed)}` : pair;
  });
  return `${host}${inPath.join('/')}${inQuery ? `?${inQuery.join('&')}` : ''}${place}`;
}

const says = (search: string, value: string) =>
  small(decoded(search.replaceAll('+', ' '))).includes(small(value));

const encoded = (text: string) =>
  text
    .split(new RegExp(`(${OPEN}\\w+${CLOSE})`))
    .map((part, at) =>
      at % 2 ? part : encodeURIComponent(part).replaceAll(/%(3A|2C|40)/g, decodeURIComponent),
    )
    .join('');

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Put {
  step: Asking | Sending;
  /** The names of those that are in it now. */
  has: string[];
  unclear: string[];
}

/** Puts blanks where these values are. With `isAsIs`, a page that lends something stays that very page. */
function withBlanks(step: Asking | Sending, values: Record<string, string>, isAsIs = false): Put {
  const names = Object.keys(values)
    .filter((name) => small(values[name] ?? ''))
    .sort((a, b) => (values[b] ?? '').length - (values[a] ?? '').length);
  const spots: Spot[] = [];
  // The page of a form has the same parts in its address, and they are the same ones.
  withValues(step, (spot) => void (spot.isRest || spots.push(spot)));
  const unclear: string[] = [];
  for (const name of names) {
    const value = values[name] ?? '';
    if (!value.includes('/') || !decoded(step.address).includes(value)) continue;
    const parts = value.split('/').map((part, at) => `${name}${at + 1}=${part}`);
    unclear.push(
      `"${value}" is more than one part of the address. Give each a blank of its own, like ${parts.join(' ')}.`,
    );
  }
  /** For a short one: only what the site calls the same, or what is about the same thing. */
  const only = new Map<string, string[]>();
  for (const name of names) {
    const value = small(values[name] ?? '');
    const same = spots.filter(({ text }) => small(text) === value);
    if (!isShort(value) || same.length < 2) continue;
    const called = same.filter((spot) => small(spot.called) === small(name));
    const own = same.filter((spot) => ITS_NUMBER.test(spot.called));
    const inPath = same.filter((spot) => spot.called === '');
    const others = names.filter((one) => one !== name && small(values[one] ?? '') === value);
    const isOther = (spot: Spot) => others.some((one) => small(one) === small(spot.called));
    // Left in the address, all others would be written over this one.
    const isRisky = step.do === 'send' && inPath.length > 0 && others.length === 0;
    if (inPath.length === 1 && own.length > 0 && called.every((spot) => own.includes(spot))) {
      only.set(name, ['', ...own.map((spot) => spot.called)]);
    } else if (called.length === 1 && !isRisky) only.set(name, [called[0]?.called ?? '']);
    else if (inPath.length === 1 && same.every((spot) => inPath.includes(spot) || isOther(spot))) {
      only.set(name, ['']);
    } else if (called.length === 1) {
      unclear.push(
        `"${value}" is in the address too, and that would be the same one each time. Is it another thing there? Then give it a blank of its own, like its_id=${value}.`,
      );
    } else {
      const all = same.map((spot) => spot.called || 'the address').join(', ');
      unclear.push(
        `"${value}" is there ${same.length} times: ${all}. Call the blank the same as the right one.`,
      );
    }
  }
  const has = new Set<string>();
  const put = ({ called, text }: Spot) => {
    let changed = text;
    for (const name of names) {
      const value = small(values[name] ?? '');
      if (only.get(name)?.includes(called) === false) continue;
      if (small(text) === value) {
        has.add(name);
        return mark(name);
      }
      if (isShort(value) || isCode(text) || isMade(text)) continue;
      const inside = new RegExp(
        `(?<![\\p{L}\\p{N}${OPEN}])${literally(value)}(?![\\p{L}\\p{N}${CLOSE}])`,
        'giu',
      );
      if (!inside.test(changed)) continue;
      has.add(name);
      changed = changed.replaceAll(inside, mark(name));
    }
    return changed === text ? undefined : changed;
  };
  return {
    step: withValues(step, put, isAsIs ? [] : Object.values(values)),
    has: [...has],
    unclear,
  };
}

/** Takes the marks out again. */
function finished(step: Asking | Sending): Asking | Sending {
  const next = withAlong(step, (leaf): Sent => {
    if (typeof leaf === 'string') return written(leaf);
    if (typeof leaf !== 'object' || leaf === null || 'cookie' in leaf) return leaf;
    return isLent(leaf) ? { page: written(leaf.page) } : { number: written(leaf.number) };
  });
  const inPath = (path: Path): Path =>
    path.map((part) => {
      if (typeof part === 'string') return written(part);
      return typeof part === 'object' && 'is' in part ? { ...part, is: written(part.is) } : part;
    });
  const fields = Object.entries(step.fields).map(([name, path]) => [name, inPath(path)]);
  return { ...next, address: written(next.address), fields: Object.fromEntries(fields) };
}

/** Something that a site made up for one thing, and not a word like "all" that can be anywhere. */
const isId = (text: string) =>
  (/\d/.test(text) ? text.length > 2 : text.length > 5) && !/\s/.test(text) && text.length < 200;

interface Leading {
  path: Path;
  /** What it is one of, for when nobody can say which one to take next time. */
  unclear?: string;
}

/** Where each value in some data is. */
type Places = Map<string, Path[]>;
const MOST_ALIKE = 20;
function placesIn(data: unknown): Places {
  const places: Places = new Map();
  const walk = (value: unknown, path: Path): void => {
    if (Array.isArray(value)) for (const [at, one] of value.entries()) walk(one, [...path, at]);
    else if (isGroup(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (!isNote(name)) walk(one, [...path, name]);
      }
    } else if (value !== null && isId(String(value))) {
      const there = places.get(String(value));
      if (!there) places.set(String(value), [path]);
      else if (there.length < MOST_ALIKE) there.push(path);
    }
  };
  walk(data, []);
  return places;
}

/** The way to one of these. In a list it is the first one, or the one that says what was given. */
function wayTo(data: unknown, places: Path[], values: Record<string, string>): Leading | undefined {
  const found = places.map((place): Leading => {
    const path: Path = [];
    let here = data;
    let unclear: string | undefined;
    for (const part of place) {
      const next = allAt(here, [part])[0];
      const its = typeof part === 'number' ? whichOne(here as unknown[], next, values) : undefined;
      if (typeof part === 'number' && part > 0 && !its) {
        unclear ??= `It is number ${part + 1} of ${textOf(path) || 'the answer'}.`;
      }
      path.push(its ?? part);
      here = next;
    }
    return { path, ...(unclear && { unclear }) };
  });
  // The one that says why it is that one, and otherwise the first and shortest.
  const rank = ({ path, unclear }: Leading) =>
    (unclear ? 100 : 0) + (path.some((part) => typeof part === 'object') ? 0 : 10) + path.length;
  return found.toSorted((a, b) => rank(a) - rank(b))[0];
}

/** What tells this one of a list from all the others: a part of it that says one of the values. */
function whichOne(list: unknown[], one: unknown, values: Record<string, string>) {
  if (!isGroup(one)) return undefined;
  const says = (other: unknown, name: string) =>
    isGroup(other) && ['string', 'number'].includes(typeof other[name])
      ? small(String(other[name]))
      : undefined;
  for (const [blank, value] of Object.entries(values)) {
    for (const name of Object.keys(one)) {
      if (says(one, name) !== small(value) || /[[\]="\s]/.test(name)) continue;
      if (list.filter((other) => says(other, name) === small(value)).length === 1) {
        return { its: [name], is: mark(blank) };
      }
    }
  }
  return undefined;
}

/** Some data calls its parts by what was asked for: { installs: { jq: 60628 } }. */
const withNames = (fields: Record<string, Path>, values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(fields).map(([field, path]): [string, Path] => {
      const blankFor = (part: unknown) =>
        Object.keys(values).find((name) => part === values[name] && !isCss(part));
      return [field, path.map((part) => (blankFor(part) ? mark(blankFor(part) ?? '') : part))];
    }),
  );

const has = (put: Put, names: string[]) => names.every((name) => put.has.includes(name));

/** The name of what is read, and not one that is a blank already. */
function nameFor(path: Path, taken: string[]): string {
  const last = String(path.findLast((part) => typeof part === 'string') ?? '').replaceAll(
    /\W+/g,
    '_',
  );
  let name = /^[a-z]\w*$/i.test(last) ? last : 'found';
  while (taken.includes(name)) name = `its_${name}`;
  return name;
}

interface Chain {
  first: Once;
  steps: (Asking | Sending)[];
  /** Why nobody can say which one to take next time. */
  unclear?: string | undefined;
}

/**
 * The way from values to something that a page did: a question before it had them, and something in the
 * answer to that one was in the next.
 */
function chained(
  last: Once,
  before: Once[],
  values: Record<string, string>,
  placesOf: (one: Once) => Places,
): Chain | undefined {
  const names = Object.keys(values);
  const own = withBlanks(last.step, values);
  for (const first of before.toReversed()) {
    if (first.step.do !== 'get' || typeof first.data !== 'object') continue;
    const asked = withBlanks(first.step, values);
    const read = new Map<string, { name: string; lead: Leading }>();
    const next = withValues(own.step, ({ text }) => {
      if (!isId(text) || text.includes(OPEN)) return undefined;
      const known = read.get(text);
      const lead = known?.lead ?? wayTo(first.data, placesOf(first).get(text) ?? [], values);
      if (!lead) return undefined;
      const taken = [...names, ...[...read.values()].map(({ name }) => name)];
      const name = known?.name ?? nameFor(lead.path, taken);
      read.set(text, { name, lead });
      return mark(name);
    });
    if (read.size === 0) continue;
    const leads = [...read.values()];
    // Which one of a list it is can say it as well.
    const said = leads.flatMap(({ lead }) =>
      lead.path.flatMap((part) => (typeof part === 'object' && 'is' in part ? part.is : [])),
    );
    const isAll = names.every(
      (name) => own.has.includes(name) || asked.has.includes(name) || said.includes(mark(name)),
    );
    if (!isAll) continue;
    const fields = Object.fromEntries(leads.map(({ name, lead }) => [name, lead.path]));
    const unclear = leads.find(({ lead }) => lead.unclear)?.lead.unclear;
    return { first, steps: [{ ...asked.step, fields }, next], unclear };
  }
  return undefined;
}

/** Of two that show as much, one question is better than two. */
const SIMPLER = 3;
/** Less than all that came of what someone did. */
const EARLIER = 0.001;
const SAMPLE = 5;
/** Asking them all again would be a lot for one site. */
const MOST_AGAIN = 6;

/** Something that nobody has, and that a site has nothing for. */
const nonsense = (values: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      isNumber(value) ? String(Number(value) + 1) : 'zqxvkj',
    ]),
  );

/** Not another one: "tea-1.2.tar.gz", "tea@v2" and "tea:latest" are the same tea. */
const SAME_ONE = /^(?:[@:]|[-_.]?v?\d)/i;
const A_FILE = /\.(?:gz|zip|pdf|png|jpe?g|svg|json|xml|rss|txt)$/i;

/**
 * Another one of the same kind, that the page leads to: beside /gems/rails that can be /gems/rake. For
 * what a site has a page of its own for, it has nothing to say about nonsense. And for a search it is a
 * word that the page says a lot.
 */
function another(
  page: PageWords,
  values: Record<string, string>,
): { others: Record<string, string>; isLike: boolean } | undefined {
  const { url, links } = page;
  const names = Object.keys(values);
  const partsOf = (address: string) =>
    address
      .replace(/\/?(?:[?#].*)?$/s, '')
      .split('/')
      .map(decoded);
  const here = partsOf(url ?? '');
  const isIt = (part: string, name: string) => small(part) === small(values[name] ?? '');
  const places = names.map((name) => here.findIndex((part, at) => at > 2 && isIt(part, name)));
  const [name, ...more] = names;
  if (name === undefined) return undefined;
  if (places.includes(-1)) {
    const asked = small(values[name] ?? '');
    const isElse = (word: string) => !word.includes(asked) && !asked.includes(word);
    const word = more.length > 0 || isNumber(asked) ? undefined : page.most().find(isElse);
    return word ? { others: { [name]: word }, isLike: false } : undefined;
  }
  const isOther = (other: string, name: string) => {
    const value = small(values[name] ?? '');
    const isAgain =
      small(other).startsWith(value) && SAME_ONE.test(small(other).slice(value.length));
    // Like "Talk:Tea", "Help:Contents" and "all.json". Those are another kind of thing.
    const isOtherKind = [/:/, A_FILE].some((kind) => kind.test(other) && !kind.test(value));
    // In /sponsors/ada the name is where a project should be.
    return !isAgain && !isOtherKind && !names.some((one) => isIt(other, one));
  };
  // What is around the page leads to all kinds of things, and its own words to more of the same kind.
  const isAbove = ({ at }: { at: number }) => Number(at < page.start);
  for (const { to } of links.toSorted((a, b) => isAbove(a) - isAbove(b))) {
    const there = partsOf(to);
    const isLike =
      there.length === here.length &&
      there.every((part, at) => (places.includes(at) ? part !== '' : part === here[at]));
    const others = names.map((name, at) => [name, there[places[at] ?? 0] ?? ''] as const);
    if (isLike && others.every(([name, other]) => isOther(other, name)))
      return { others: Object.fromEntries(others), isLike };
  }
  return undefined;
}

const SEARCH =
  /^(?:s|k|q|search|query|find|results?|keywords?|terms?|text|words?|filter|sort|tags?|topics?|type|categor(?:y|ies))$/i;
/**
 * Is the page itself about one thing, like /gems/rails or /watch?v=9bZkp7q19f0, and not a search, like
 * /search/rails?
 */
function isAboutOne({ url }: PageWords, asked: string[]): boolean {
  const isAsked = (text: string) => asked.some((one) => small(text) === small(one));
  const ids = [...(URL.parse(url ?? '')?.searchParams ?? [])];
  if (ids.some(([name, id]) => !SEARCH.test(name) && isAsked(id) && isId(id) && /\d/.test(id))) {
    return true;
  }
  const parts = (url ?? '')
    .replace(/\/?(?:[?#].*)?$/s, '')
    .split('/')
    .slice(3);
  const [before = '', last = ''] = parts.slice(-2);
  return parts.length > 1 && !SEARCH.test(before) && isAsked(decoded(last));
}

/** Is it a part of the address, like in /gems/rails/versions? Then the page is about that one too. */
const isNamedIn = ({ url }: PageWords, asked: string[]): boolean =>
  (URL.parse(url ?? '')?.pathname ?? '')
    .split('/')
    .some(
      (part, at, all) =>
        !SEARCH.test(all[at - 1] ?? '') && asked.some((one) => small(decoded(part)) === small(one)),
    );

/** Why a value that is one of many is not taken, and what to do about it. */
function whyNotTaken({ name, path, count, others }: Doubt, value = ''): string {
  const some = others.map((one) => JSON.stringify(one)).join(', ');
  return `${name}=${JSON.stringify(value)} is only there as one of ${count} things in a list${some && `, beside ${some}`}. Nothing says that they all are a ${name}, so nothing was kept. Do you want that whole list? Then say something else too that is in the same row, or put it in the manifest yourself: ${name}: '${textOf(path)}'. If not, leave ${name} out.`;
}

/** One that says a part of what someone saw. */
interface Part {
  step: Asking;
  one: Once;
  shown: ShownParts;
}

interface Help {
  /** Reads the form that some request was sent with, on the page that it came from. */
  formOf?: (request: string, names: string[]) => Promise<Field[]>;
  /** The same request, as the form on the page that it came from with something else in it. */
  asForm?: (request: string) => Promise<Sending | undefined>;
  /**
   * Someone knows already that this is the answer, so it is not compared with another one. Two things can say the
   * same: many orders are sent.
   */
  isSure?: boolean;
}

/**
 * Works out how to get from what someone typed to what a page shows, or to what they changed there: which
 * of all that the page asked and sent was it, where in that are the values, and which parts of the answer
 * does the page show?
 *
 * `ask` asks a question once more, about nonsense. What is there for that too is a menu or a setting, and
 * not the answer. It gives nothing when the site has nothing for it.
 *
 * With `seen`, it looks for that, and not for all that the page shows.
 *
 */
export async function waysFrom(
  all: Once[],
  page: PageWords,
  values: Record<string, string>,
  ask: (step: Asking, request: string) => Promise<unknown>,
  seen: Seen = {},
  { formOf = async () => [], asForm = async () => undefined, isSure = false }: Help = {},
): Promise<WaysFound> {
  const names = Object.keys(values);
  const asked = Object.values(values);
  const given = values;
  const isOne = isAboutOne(page, asked);
  const isSearch = names.length > 0 && !isOne && !isNamedIn(page, asked);
  const isSeen = Object.keys(seen).length > 0;
  const look = (data: unknown, beside: Beside = {}) => {
    const more = { asked, isOne, isSearch, ...beside };
    return isSeen ? seenIn(data, page, seen, more) : shownIn(data, page, more);
  };
  const [ways, unclear]: [(WayFound & { rank: number })[], Set<string>] = [[], new Set()];
  const silent: Once[] = [];
  const copied: WaysFound['copied'] = [];
  let near: WaysFound['near'];
  /** The rank of the best change that nobody can take over. What counts for less is not what someone meant. */
  let lost = 0;
  const added = new Set<string>();
  const add = (steps: WayFound['steps'], more: Omit<WayFound, 'steps'>, rank: number) => {
    // A page can ask the same twice.
    const code = JSON.stringify(steps.map(({ fields: _, ...step }) => step));
    if (added.has(code)) return;
    added.add(code);
    ways.push({ ...more, steps: steps.map(finished), rank });
  };
  /** Those that say only a part of what someone saw. */
  const parts: Part[] = [];
  /** Questions about just this, and others of the same page that are not about it. */
  const [about, around]: [Pick<Part, 'step' | 'one'>[], Once[]] = [[], []];
  const addShown = (
    steps: WayFound['steps'],
    requests: string[],
    one: Once,
    shown: ShownParts,
    more = 1,
  ) => {
    const { values, rows: own, lists = {} } = pick(one.data, shown.fields);
    const rows = [...own, ...Object.values(lists).flat()];
    const { score, others } = shown;
    const fields = withNames(shown.fields, given);
    const last = steps.at(-1);
    if (!last) return;
    if (shown.missing?.length) {
      if (steps.length === 1) parts.push({ step: last as Asking, one, shown });
      return;
    }
    const sample = { values, rows: rows.slice(0, SAMPLE) };
    add(
      [...steps.slice(0, -1), { ...last, fields }],
      { requests, score, others, sample },
      score * more,
    );
  };

  const looked = new Map<Once, Places>();
  const placesOf = (one: Once) => {
    const places = looked.get(one) ?? placesIn(one.data);
    looked.set(one, places);
    return places;
  };
  /** What someone sent last with all of that in it. The page where they did it was there before. */
  let sent = -1;
  const wasThere = (one: Once) =>
    all.some(
      ({ step, turn = 0 }) =>
        turn < sent && step.do === 'get' && addressOf(step) === addressOf(one.step),
    );
  /** So a question of that page counts for less, also when the page asks it again after that. */
  const worth = (one: Once) => (wasThere(one) ? EARLIER : 1);
  const direct: { one: Once; step: Asking; shown: ShownParts }[] = [];
  const changes: { one: Once; at: number; steps: WayFound['steps']; requests: string[] }[] = [];
  const chains: { one: Once; chain: Chain; shown?: ShownParts | undefined }[] = [];
  for (const [at, one] of [...all.entries()].toReversed()) {
    const put = withBlanks(one.step, values);
    const isDirect = has(put, names);
    if (put.step.do === 'send') {
      if (isSeen) continue;
      for (const problem of put.unclear) unclear.add(problem);
      if (isDirect && put.unclear.length === 0) {
        changes.push({ one, at, steps: [put.step], requests: [one.request] });
        sent = Math.max(sent, one.turn ?? 0);
      } else {
        linkUp(one, at);
        if (!near && put.has.length > 0 && !isDirect) near = nearly(one, at, put);
      }
      continue;
    }
    if (isDirect && put.unclear.length === 0) about.push({ one, step: put.step });
    if (put.has.length === 0) around.push(one);
    const shown = look(one.data);
    if (!shown) {
      if (names.length > 0 && isDirect) silent.push(one);
      continue;
    }
    for (const problem of put.unclear) unclear.add(problem);
    if (!isDirect) linkUp(one, at, shown);
    else if (put.unclear.length === 0) direct.push({ one, step: put.step, shown });
  }

  function nearly({ request, from }: Once, at: number, put: Put): WaysFound['near'] {
    const step = finished(put.step) as Sending;
    const before = all.slice(0, at).map(({ data }) => data);
    const same = copiedIn(step, { values, from, before: before.reverse() })?.names ?? [];
    const sent: string[] = [];
    withValues(put.step, ({ called, text }) => {
      if (called && text && !text.includes(OPEN) && !same.includes(called)) {
        sent.push(`${called}=${text}`);
      }
      return undefined;
    });
    const lacks = names.filter((name) => !put.has.includes(name));
    return { request, has: put.has, lacks, sent };
  }

  function linkUp(one: Once, at: number, shown?: ShownParts) {
    const chain = chained(one, all.slice(0, at), values, placesOf);
    if (chain) chains.push({ one, chain, shown });
  }

  const asks = new Map<string, Promise<{ other: unknown; instead: string[] } | undefined>>();
  /** What comes back for something else. Undefined when nobody could ask that. */
  const askAbout = (step: Asking, { request }: Once, others: Record<string, string>) => {
    const question = filled(finished(step), others) as Asking;
    const { fields: _, ...what } = question;
    const code = JSON.stringify(what);
    const known = asks.get(code);
    if (known) return known;
    if (asks.size >= MOST_AGAIN) return Promise.resolve(undefined);
    const answer = ask(question, request).then(
      (other) => ({ other, instead: Object.values(others) }),
      () => undefined,
    );
    asks.set(code, answer);
    return answer;
  };
  const beside = another(page, values);
  const compare = async (step: Asking, one: Once) => {
    const again = await askAbout(step, one, nonsense(values));
    const isNothing = again !== undefined && again.other === undefined;
    if (!isNothing || !beside) return again;
    const like = await askAbout(step, one, beside.others);
    return like ? { ...like, isLike: beside.isLike && like.other !== undefined } : again;
  };

  async function addChained({ one, chain, shown }: (typeof chains)[number]) {
    const step = chain.steps[0] as Asking;
    const again = await askAbout(step, chain.first, nonsense(values));
    if (!again) return;
    // What is there for nonsense too did not come from what someone was looking for.
    const read = (data: unknown, given: Record<string, string>) =>
      pick(data, (filled(finished(step), given) as Asking).fields).values;
    const [then, now] = [read(chain.first.data, values), read(again.other, nonsense(values))];
    if (Object.entries(then).some(([name, value]) => now[name] === value)) return;
    if (chain.unclear) {
      unclear.add(
        `${one.request} used something from the answer to ${chain.first.request}. ${chain.unclear} What it says there tells which one to take next time, so give that as a blank too.`,
      );
      return;
    }
    const requests = [chain.first.request, one.request];
    if (shown) addShown(chain.steps, requests, one, shown, worth(one));
    else await addChange({ one, at: all.indexOf(one), steps: chain.steps, requests }, 0.5);
  }

  /** Only what someone changed, and nothing that belongs to that one thing. */
  async function addChange({ one, at, steps, requests }: (typeof changes)[number], rank = 1) {
    const nothing = { score: 0, others: [], sample: { values: {}, rows: [] } };
    const last = steps.map(finished).at(-1);
    if (last?.do !== 'send') return;
    const before = all.slice(0, at).filter(({ turn }) => turn !== undefined);
    const whole = steps.length === 1 ? await asForm(one.request) : undefined;
    const isIts = isOfOne(one.from, values);
    const form = whole || isIts ? await formOf(one.request, namesAlong(last.body)) : [];
    const said = before.map(({ data }) => data).reverse();
    const copies = copiedIn(last, { values, from: one.from, before: said, form });
    const put = whole && withBlanks(whole, values);
    // What belongs to this one only is on the page of each of them, in the same form. And some pages have another
    // key or number in it each time that they open.
    const isOfPage = copies ? !copies.without : whole && isOtherNow(last, whole, form);
    if (isOfPage && put && has(put, names) && put.unclear.length === 0) {
      add([put.step], { requests, ...nothing }, rank);
      return;
    }
    if (copies) {
      const found = {
        ...{ request: one.request, names: copies.names, isLeftOut: copies.without !== undefined },
      };
      if (copies.without) {
        copied.push(found);
        add([...steps.slice(0, -1), copies.without], { requests, ...nothing }, rank);
      } else {
        copied.push({ ...found, way: { requests, steps: steps.map(finished), ...nothing } });
        lost = Math.max(lost, rank);
      }
      return;
    }
    add(steps, { requests, ...nothing }, rank);
  }

  /** The thing says only the number of what it belongs to, and a list beside it has its name. */
  function joined(name: string, its: Map<string, string>) {
    const says = sayer(page, seen[name] ?? '');
    for (const { one, step } of about) {
      for (const other of around) {
        const wanted = { name, says: (text: string) => says(text) === 'all' };
        const { address } = other.step;
        const found = joinedIn(one.data, other.data, { ...wanted, address });
        if (!found) continue;
        const { from, list, key, value, said } = found;
        const code = `${one.request} ${textOf(from)}`;
        const called =
          its.get(code) ?? nameFor(from, [...names, ...Object.keys(seen), ...its.values()]);
        its.set(code, called);
        const way: Path = [...list, { its: [key], is: mark(called) }, ...value];
        const question = { ...(other.step as Asking), fields: { [name]: way } };
        const shown = { fields: { [called]: from }, score: 0, others: [] };
        return { name, said, request: other.request, question, part: { one, step, shown } };
      }
    }
    return undefined;
  }

  /** What someone saw can come from two answers, like a thing and its price. */
  function putTogether() {
    const left = new Set(Object.keys(seen));
    const taken: typeof parts = [];
    const newIn = ({ shown }: (typeof parts)[number]) =>
      Object.keys(shown.fields).filter((name) => left.has(name));
    while (left.size > 0) {
      const [best] = parts.toSorted(
        (a, b) => newIn(b).length - newIn(a).length || b.shown.score - a.shown.score,
      );
      const names = best ? newIn(best) : [];
      if (!best || names.length === 0) break;
      const fields = Object.fromEntries(names.map((name) => [name, best.shown.fields[name] ?? []]));
      taken.push({ ...best, shown: { ...best.shown, fields } });
      for (const name of names) left.delete(name);
    }
    const lists: NonNullable<ReturnType<typeof joined>>[] = [];
    const numbers = new Map<string, string>();
    for (const name of left) {
      const found = joined(name, numbers);
      if (!found) continue;
      left.delete(name);
      lists.push(found);
      const at = taken.findIndex(({ one }) => one === found.part.one);
      const { step, one, shown } = taken[at] ?? found.part;
      const fields = { ...shown.fields, ...found.part.shown.fields };
      taken.splice(at < 0 ? taken.length : at, 1, { step, one, shown: { ...shown, fields } });
    }
    const doubts = parts.flatMap(({ shown }) => shown.doubts ?? []);
    const doubted = doubts.filter(({ name }) => left.delete(name));
    for (const doubt of doubted) unclear.add(whyNotTaken(doubt, seen[doubt.name]));
    if (left.size === 0 && doubted.length > 0) return;
    const wanted = [...left].map((name) => `${name}=${JSON.stringify(seen[name])}`).join(' and ');
    if (left.size > 0) {
      const others = taken.map(({ one, shown }) => {
        return `${one.request} says ${Object.keys(shown.fields).join(' and ')}. `;
      });
      const isApart = left.size > 1 ? ', not for one and the same thing' : '';
      const why = `Nothing that came back says ${wanted}${isApart}. ${others.join('')}Say it the way the page has it, or leave it out.`;
      if (names.length === 0 || direct.length + silent.length > 0) unclear.add(why);
      return;
    }
    const all = taken.map(({ one, shown }) => pick(one.data, shown.fields));
    const rows = all.findLast((one) => one.rows.length > 0)?.rows ?? [];
    const sample = {
      values: Object.assign(
        ...[{}, ...all.map(({ values }) => values)],
        Object.fromEntries(lists.map(({ name, said }) => [name, said])),
      ),
      rows: rows.slice(0, SAMPLE),
    };
    const requests = [...taken.map(({ one }) => one.request), ...lists.map((one) => one.request)];
    add(
      [
        ...taken.map(({ step, shown }) => ({ ...step, fields: withNames(shown.fields, given) })),
        ...lists.map(({ question }) => question),
      ],
      { requests, score: 1, others: [], sample },
      1,
    );
  }

  // One after the other, so that the last one that was sent comes first.
  for (const change of changes) await addChange(change);
  const most = (a: { shown?: ShownParts | undefined }, b: typeof a) =>
    (b.shown?.score ?? 0) - (a.shown?.score ?? 0);
  await Promise.all([
    ...direct.toSorted(most).map(async ({ one, step, shown }) => {
      if (names.length === 0 || isSure) {
        return addShown([step], [one.request], one, shown, SIMPLER);
      }
      // Some pages only have what they lend when someone looks for something there.
      const asIs = withBlanks(one.step, values, true).step as Asking;
      const isOther = JSON.stringify(asIs) !== JSON.stringify(step);
      const first = await compare(step, one);
      const again = first ?? (isOther ? await compare(asIs, one) : undefined);
      // When nobody can tell what is always there, it could be all of it. But someone who says what they
      // want can tell.
      const left = again || isSeen ? look(one.data, again) : undefined;
      const more = SIMPLER * worth(one);
      if (left) addShown([again && !first ? asIs : step], [one.request], one, left, more);
      else silent.push(one);
    }),
    ...chains.toSorted(most).map(addChained),
  ]);
  if (isSeen && ways.length === 0) putTogether();
  const ranked = ways
    .filter(({ rank, steps }) => rank >= lost || steps.at(-1)?.do === 'send')
    .toSorted((a, b) => b.rank - a.rank);
  return {
    ...{ ways: ranked.map(({ rank: _, ...way }) => way), unclear: [...unclear] },
    silent: silent.filter((one) => !wasThere(one)).map(({ request }) => request),
    copied,
    ...(isOne && beside?.isLike && { another: beside.others }),
    ...(near && ranked.length === 0 && { near }),
  };
}
