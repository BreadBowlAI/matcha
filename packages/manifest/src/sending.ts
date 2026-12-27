import type { Path } from './fields.ts';

/** How a site is told what to do. "get" is for asking only, so it is not one of them. */
export const methods = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type Method = (typeof methods)[number];

/** Always the same, or what is in a cookie. Many sites want to see one of theirs twice. */
export type Header = string | { cookie: string };

/**
 * What is sent, as plain data. A cookie is put in by the browser, and a number is written the way it was
 * given: many ids have more digits than a number in JavaScript can hold.
 */
export type Sent = Leaf | Sent[] | { all: Record<string, Sent> };
export type Leaf = string | number | boolean | null | { cookie: string } | { number: string };

/** Tells a site to change something, without a page. It is sent once, and never again by itself. */
export interface Sending {
  do: 'send';
  method: Method;
  address: string;
  body?: Sent;
  /** Most sites take JSON. Others want it the way that a form on a page sends it. */
  as?: 'form';
  /** What to read from the answer. It can be nothing at all. */
  fields: Record<string, Path>;
  headers: Record<string, Header>;
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
export const isNumber = (text: string): boolean => NUMBER.test(text);

const isGroup = (sent: Sent): sent is { all: Record<string, Sent> } =>
  typeof sent === 'object' && sent !== null && 'all' in sent;

function leavesOf(sent: Sent): Leaf[] {
  if (Array.isArray(sent)) return sent.flatMap(leavesOf);
  return isGroup(sent) ? Object.values(sent.all).flatMap(leavesOf) : [sent];
}

/** The ones that have to be a number. */
export const numbersIn = (sent: Sent = null): string[] =>
  leavesOf(sent).flatMap((one) =>
    typeof one === 'object' && one !== null && 'number' in one ? one.number : [],
  );

/** Every text in there that can have blanks in it. */
export const textsIn = (sent: Sent = null): string[] => [
  ...leavesOf(sent).filter((one) => typeof one === 'string'),
  ...numbersIn(sent),
];

/** The same, with something else for each value. */
export function withLeaves(sent: Sent, put: (leaf: Leaf) => Sent): Sent {
  if (Array.isArray(sent)) return sent.map((one) => withLeaves(one, put));
  if (!isGroup(sent)) return put(sent);
  const all = Object.entries(sent.all).map(([name, one]) => [name, withLeaves(one, put)] as const);
  return { all: Object.fromEntries(all) };
}

/** The data that it stands for. Nobody has looked up the cookies. */
export function plainOf(sent: Sent): unknown {
  if (Array.isArray(sent)) return sent.map(plainOf);
  if (isGroup(sent)) {
    return Object.fromEntries(Object.entries(sent.all).map(([name, one]) => [name, plainOf(one)]));
  }
  if (typeof sent !== 'object' || sent === null) return sent;
  return 'number' in sent ? sent.number : null;
}

type CookieOf = (name: string) => string;

function jsonOf(sent: Sent, cookie: CookieOf): string {
  if (Array.isArray(sent)) return `[${sent.map((one) => jsonOf(one, cookie)).join(',')}]`;
  if (typeof sent !== 'object' || sent === null) return JSON.stringify(sent);
  if ('number' in sent) return sent.number;
  if ('cookie' in sent) return JSON.stringify(cookie(sent.cookie));
  const all = Object.entries(sent.all).map(
    ([name, one]) => `${JSON.stringify(name)}:${jsonOf(one, cookie)}`,
  );
  return `{${all.join(',')}}`;
}

/** A form has names, and only texts for them. One with a list is there a few times. */
function formOf(sent: Sent, cookie: CookieOf): string {
  const textOf = (one: Leaf): string => {
    if (typeof one !== 'object' || one === null) return String(one ?? '');
    return 'number' in one ? one.number : cookie(one.cookie);
  };
  const all = isGroup(sent) ? Object.entries(sent.all) : [];
  const pairs = all.flatMap(([name, one]) =>
    leavesOf(one).map((each): [string, string] => [name, textOf(each)]),
  );
  return new URLSearchParams(pairs).toString();
}

/** What goes over the line, and what kind of thing that is. */
export function writtenOut(
  { body, as }: Pick<Sending, 'body' | 'as'>,
  cookie: CookieOf,
): { text: string; type: string } | undefined {
  if (body === undefined) return undefined;
  return as === 'form'
    ? { text: formOf(body, cookie), type: 'application/x-www-form-urlencoded;charset=UTF-8' }
    : { text: jsonOf(body, cookie), type: 'application/json' };
}

/** What a page has sent, as what a manifest would say. Undefined when that can't say it. */
export function sentFrom(text: string, type: string): Pick<Sending, 'body' | 'as'> | undefined {
  // Some say that their JSON is a form. Then the browser need not ask another site first if it may.
  if (/\bx-www-form-urlencoded\b/i.test(type) && !/^\s*[[{]/.test(text)) {
    const all = new Map<string, string[]>();
    for (const [name, value] of new URLSearchParams(text)) {
      all.set(name, [...(all.get(name) ?? []), value]);
    }
    const pairs = [...all].map(([name, [first = '', ...others]]): [string, Sent] => [
      name,
      others.length > 0 ? [first, ...others] : first,
    ]);
    return { body: { all: Object.fromEntries(pairs) }, as: 'form' };
  }
  try {
    return { body: JSON.parse(text, asSent) as Sent };
  } catch {
    return undefined;
  }
}

/** Too many digits, so the last ones would be other ones. */
export const isTooLong = (value: number) => Number.isInteger(value) && !Number.isSafeInteger(value);

function asSent(_: string, value: unknown, { source }: { source?: string } = {}): Sent {
  if (typeof value === 'number' && source && isTooLong(value)) return { number: source };
  const isAll = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isAll ? { all: value as Record<string, Sent> } : (value as Sent);
}
