import { isGroup } from './fields.ts';
import {
  isLent,
  namesAlong,
  plainOf,
  restOf,
  type Sending,
  type Sent,
  type Spot,
  textIn,
} from './sending.ts';
import { blanksOfText } from './shortcuts.ts';

/** A field of a form on a page, with what the site has put in it. A box that is not ticked is empty. */
export interface Field {
  name: string;
  value: string;
  /** Nobody sees it, so nobody can change it. */
  isHidden: boolean;
}

interface Here {
  values: Record<string, string>;
  /** What the site had said before, the last answer first. */
  before: unknown[];
  /** The page that sent it. */
  from?: string | undefined;
  /** The form on that page with these names in it. */
  form?: Field[] | undefined;
}

/** What goes along as it was, and belongs to this one thing only. */
export interface Copied {
  names: string[];
  /** The same without all that. Undefined when it can't be left out. */
  without?: Sending | undefined;
}

/** What a site calls the thing itself, and not another one that it belongs to. */
const OWN_ID = /^(?:_?id|iid|number|index|key|slug|uuid|name|handle|login|username)$/i;
const ANY_ID = /(?:^|[_-])(?:id|iid|uuid|key)$|I[dD]$/;

const textOf = (value: unknown) => String(value ?? '');
/** A site says it with null, and its page with an empty list, or the other way around. */
const isNothing = (value: unknown) =>
  value === undefined ||
  textOf(value) === '' ||
  (typeof value === 'object' && value !== null && Object.keys(value).length === 0);
const isSame = (one: unknown, other: unknown) => {
  if (isNothing(one) || isNothing(other)) return isNothing(one) && isNothing(other);
  if (typeof one === 'object') return JSON.stringify(one) === JSON.stringify(other);
  return typeof other !== 'object' && textOf(one) === textOf(other);
};
/** So little that it can be the same for no reason. */
const isLittle = (value: unknown) => isNothing(value) || ['0', 'false'].includes(textOf(value));

/** One thing that was sent, by its name. */
interface Entry {
  name: string;
  sent: Sent;
  spot: Spot;
}

/** With { op: 'add', path: '/done', value: true }, the path says what it is. */
function entriesOf(sent: Sent, spot: Spot = []): Entry[] {
  if (typeof sent !== 'object' || sent === null) return [];
  if ('written' in sent) return entriesOf(sent.of, spot);
  if ('all' in sent) {
    return Object.entries(sent.all).map(([name, one]) => ({
      name,
      sent: one,
      spot: [...spot, name],
    }));
  }
  if (!Array.isArray(sent)) return [];
  return sent.flatMap((one, at) => {
    if (typeof one !== 'object' || one === null || !('all' in one)) return [];
    const { path, value } = one.all;
    if (typeof path !== 'string' || value === undefined) return [];
    return { name: path.split('/').at(-1) ?? '', sent: value, spot: [...spot, at] };
  });
}

const blanksIn = (sent: Sent): string[] => {
  if (Array.isArray(sent)) return sent.flatMap(blanksIn);
  if (typeof sent === 'string') return blanksOfText(sent);
  if (typeof sent !== 'object' || sent === null || isLent(sent)) return [];
  if ('number' in sent) return blanksOfText(sent.number);
  return 'written' in sent ? blanksIn(sent.of) : Object.values(sent.all).flatMap(blanksIn);
};
const isOnlyBlank = (sent: Sent) => {
  const text = typeof sent === 'object' && sent && 'number' in sent ? sent.number : sent;
  return typeof text === 'string' && /^\{\w+\}$/.test(text);
};

/** Every value in there that has a name, also deep inside. */
const allOf = (sent: Sent): Entry[] => entriesOf(sent).flatMap((one) => [one, ...allOf(one.sent)]);

const partsOf = (address = '') => {
  const url = URL.parse(address, 'https://any.example');
  const all = [...(url?.pathname.split('/') ?? []), ...(url?.searchParams.values() ?? [])];
  return all.map((part) => decoded(part).toLowerCase());
};
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Does each thing have a page of its own, like /tasks/7? */
export const isOfOne = (from: string | undefined, values: Record<string, string>): boolean =>
  Object.values(values).some((value) => value && partsOf(from).includes(value.toLowerCase()));

/**
 * A page can send all of a thing when someone changed one part of it: { id: 7, title: 'Tea', done: true }.
 * Sent for another one, that would write the title of this one over the title of that one. So here is what
 * the site had said of this thing before, and what goes along just like that.
 */
export function copiedIn(step: Sending, here: Here): Copied | undefined {
  // The rest of a form comes from the page of each one, so nothing of this one goes along.
  if (step.body === undefined || restOf(step)) return undefined;
  const inData = copiesOfData(step, step.body, here);
  const names = [...new Set([...inData.map(({ name }) => name), ...copiesOfForm(step.body, here)])];
  if (names.length === 0) return undefined;
  // By its own rules this only says what changes, so all else stays as it is.
  const isPart = step.method === 'PATCH' && inData.length === names.length;
  const body = isPart
    ? without(
        step.body,
        inData.map(({ spot }) => String(spot)),
      )
    : null;
  const isLeft = allOf(body).some(({ name, sent }) => !ANY_ID.test(name) && !isGroupOf(sent));
  return { names, ...(isLeft && { without: { ...step, body } }) };
}
const isGroupOf = (sent: Sent) => entriesOf(sent).length > 0;

function copiesOfData(step: Sending, body: Sent, { values, before, from }: Here): Entry[] {
  const all = allOf(body);
  const [path = ''] = step.address.split('?');
  const ids = new Set([
    ...blanksOfText(step.address),
    ...all
      .filter(({ name, sent }) => ANY_ID.test(name) && isOnlyBlank(sent))
      .flatMap(({ sent }) => blanksIn(sent)),
    ...Object.keys(values).filter((name) => isOfOne(from, { [name]: values[name] ?? '' })),
  ]);
  const its = [...ids].flatMap((name) => values[name]?.toLowerCase() || []);
  const things = before.flatMap((data) => thingsIn(data, its));
  const isOnIt =
    /\{\w+\}\/?$/.test(path) ||
    all.some(({ name, sent }) => OWN_ID.test(name) && isOnlyBlank(sent));
  const isIts = ({ name, sent }: Entry) => {
    const value = plainOf(sent);
    if (isLittle(value) && !isOnIt) return false;
    const its = things.find((one) => Object.hasOwn(one, name))?.[name];
    // One of the values can be a word in it, like "Sencha" in the name of that tea.
    if (blanksIn(sent).length > 0) return isAlike(value, its, values);
    if (its !== undefined && isSame(value, its)) return true;
    // Some sites don't say what is empty. It can only be left out where that changes nothing.
    if (its === undefined && isNothing(value) && step.method === 'PATCH') return things.length > 0;
    // Its number can have another name here: { post_id: 7 }.
    const isId = ANY_ID.test(name) && !isLittle(value);
    return isId && things.some((one) => idsOf(one).some((id) => isSame(value, id)));
  };
  const look = (sent: Sent, spot: Spot): Entry[] =>
    entriesOf(sent, spot).flatMap((one) => {
      const isGiven = isOnlyBlank(one.sent) || hasLent(one.sent);
      return !isGiven && isIts(one) ? [one] : look(one.sent, one.spot);
    });
  return look(body, []);
}

const isAlike = (value: unknown, its: unknown, values: Record<string, string>) =>
  typeof value === 'string' &&
  typeof its === 'string' &&
  value.replaceAll(/\{(\w+)\}/g, (all, name) => values[name] ?? all).toLowerCase() ===
    its.toLowerCase();

const idsOf = (thing: Record<string, unknown>) =>
  Object.keys(thing).flatMap((name) =>
    ANY_ID.test(name) && OWN_ID.test(name) ? [thing[name]] : [],
  );

const hasLent = (sent: Sent): boolean =>
  isLent(sent) || allOf(sent).some((one) => isLent(one.sent));

const MOST_THINGS = 200;
/** What an answer says about the thing with one of these ids. */
function thingsIn(data: unknown, ids: string[]): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const walk = (value: unknown): void => {
    if (found.length >= MOST_THINGS) return;
    if (Array.isArray(value)) for (const one of value) walk(one);
    else if (isGroup(value)) {
      const isIt = Object.entries(value).some(
        ([name, one]) =>
          OWN_ID.test(name) && typeof one !== 'object' && ids.includes(textOf(one).toLowerCase()),
      );
      if (isIt) found.push(value);
      for (const one of Object.values(value)) walk(one);
    }
  };
  walk(data);
  return found;
}

/**
 * A form to change something comes with what is there now. When each thing has a page of its own with that
 * form, all that nobody typed is only about this one.
 */
function copiesOfForm(body: Sent, { values, from, form = [] }: Here): string[] {
  if (!isOfOne(from, values)) return [];
  const sent = new Map(entriesOf(body).map((one) => [one.name, one.sent]));
  // A count that begins with 0 says nothing about anyone.
  const isFilledIn = form.some(({ isHidden, value }) => !isHidden && !/^0?$/.test(value));
  return form.flatMap(({ name, value, isHidden }) => {
    const its = sent.get(name);
    if (its !== undefined && (blanksIn(its).length > 0 || hasLent(its))) return [];
    // An id or a version of it. "1" is mostly a yes.
    if (isHidden) return its !== undefined && /\d/.test(value) && !/^[01]$/.test(value) ? name : [];
    // A box that is not ticked is not sent, and the others may have it ticked.
    return isFilledIn ? name : [];
  });
}

/** Is there something else now in a field that nobody had touched? Then each one who opens that page gets another. */
export function isOtherNow(step: Sending, asForm: Sending, form: Field[]): boolean {
  const set = namesAlong(asForm.body);
  const sent = new Map(entriesOf(step.body ?? null).map((one) => [one.name, one.sent]));
  return form.some(({ name, value }) => {
    const its = sent.get(name);
    const isLeft = typeof its === 'string' && !set.includes(name);
    return isLeft && value !== '' && textIn([[name, its]], name) !== textIn([[name, value]], name);
  });
}

function without(sent: Sent, spots: string[], spot: Spot = []): Sent {
  if (typeof sent !== 'object' || sent === null || isLent(sent) || 'number' in sent) return sent;
  if (Array.isArray(sent)) {
    return sent.flatMap((one, at) =>
      spots.includes(String([...spot, at])) ? [] : [without(one, spots, [...spot, at])],
    );
  }
  if ('written' in sent) return { ...sent, of: without(sent.of, spots, spot) };
  const left = Object.entries(sent.all).filter(
    ([name]) => !spots.includes(String([...spot, name])),
  );
  return {
    all: Object.fromEntries(
      left.map(([name, one]) => [name, without(one, spots, [...spot, name])]),
    ),
  };
}
