import { isSame } from './spots.ts';

/**
 * An address with blanks in it, like "/{owner}/{repo}/issues/{number}". A number that nobody has
 * named is `{id}`. `{title_}` has "_" where the value has spaces.
 */
export type AddressForm = string;

/** What shops and newsletters add to see where you came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|msclkid|mc_[ce]id|ref_src)$/;
const BLANK = /^\{([a-z][a-z0-9_]*?)(_)?\}$/;
/** A name that Matcha made up. It says nothing about what the value means. */
const MADE_UP = /^id\d*$/;
const ID = /^(\d+|[0-9a-f]{12,}|[0-9a-f-]{32,}|(?=\D*\d)(?=[^A-Z]*[A-Z])[\w-]{10,})$/;

interface Parts {
  path: string[];
  query: [string, string][];
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

function partsOf(url: URL): Parts {
  return {
    path: url.pathname.split('/').slice(1).map(decode),
    query: [...url.searchParams].filter(([key]) => !TRACKING.test(key)),
  };
}

/** The parts of the path, as people read them: "/packages/dio" has "packages" and "dio". */
export const stepsOf = (address: string) => partsOf(new URL(address)).path;

function partsOfForm(form: AddressForm): Parts {
  const [path = '', query = ''] = form.split('?');
  const pairs = query.split('&').filter(Boolean);
  return {
    path: path.split('/').slice(1).map(decode),
    query: pairs.map((pair) => {
      const [key = '', ...value] = pair.split('=');
      return [decode(key), decode(value.join('='))];
    }),
  };
}

/** Safe in a path, and easier to read than "%40". */
const encodeStep = (text: string) =>
  encodeURIComponent(text).replaceAll(/%(?:40|3A|2C|3B|24|26|3D)/g, decodeURIComponent);

/** `put` says what each part becomes, before it is made safe. */
function write({ path, query }: Parts, put = (part: string) => part): AddressForm {
  const isBlank = (text: string) => BLANK.test(text);
  const step = (text: string) => (isBlank(text) ? text : encodeStep(text));
  const answer = (text: string) => (isBlank(text) ? text : encodeURIComponent(text));
  const start = `/${path.map((part) => step(put(part))).join('/')}`;
  const pairs = query.map(([key, value]) => `${encodeURIComponent(key)}=${answer(put(value))}`);
  return pairs.length > 0 ? `${start}?${pairs.join('&')}` : start;
}

/** Finds the blanks in an address: parts that are one of these values, or look like a number. */
export function formOf(address: string, values: Record<string, string>): AddressForm {
  const left = new Map(Object.entries(values));
  let ids = 0;
  const blankFor = (part: string, isPath: boolean) => {
    for (const [name, value] of left) {
      const isJoined = part.includes('_') && isSame(part.replaceAll('_', ' '), value);
      if (!part || !(isSame(part, value) || isJoined)) continue;
      left.delete(name);
      return `{${name}${isJoined && !isSame(part, value) ? '_' : ''}}`;
    }
    return isPath && ID.test(part) ? `{id${++ids > 1 ? ids : ''}}` : part;
  };
  const { path, query } = partsOf(new URL(address));
  const isRandom = (value: string) => /[a-z]/i.test(value) && ID.test(value);
  return write({
    path: path.map((part) => blankFor(part, true)),
    query: query
      .map(([key, value]): [string, string] => [key, blankFor(value, false)])
      // A long random answer is about this one visit.
      .filter(([, value]) => !isRandom(value)),
  });
}

/** The values in an address of this form. Undefined when it is another kind of address. */
export function valuesIn(form: AddressForm, address: string): Record<string, string> | undefined {
  const wanted = partsOfForm(form);
  const { path, query } = partsOf(new URL(address));
  if (wanted.path.length !== path.length) return undefined;
  const found: Record<string, string> = {};
  const fits = (part: string, value: string | undefined) => {
    const [isBlank, name, joined] = BLANK.exec(part) ?? [];
    if (value === undefined || !isBlank) return value === part;
    if (name) found[name] = joined ? value.replaceAll('_', ' ') : value;
    return value !== '';
  };
  const has = new Map(query);
  const isSo =
    wanted.path.every((part, index) => fits(part, path[index])) &&
    wanted.query.every(([key, value]) => fits(value, has.get(key)));
  return isSo ? found : undefined;
}

/** Puts values in the blanks. Undefined when one is missing, because then nobody knows where it leads. */
export function fillIn(form: AddressForm, values: Record<string, string>): string | undefined {
  let isWhole = true;
  const put = (part: string) => {
    const [isBlank, name, joined] = BLANK.exec(part) ?? [];
    if (!isBlank) return part;
    const value = values[name ?? ''];
    // "." and ".." would lead to another page.
    if (!value || /^\.+$/.test(value)) isWhole = false;
    return (joined ? value?.replaceAll(' ', '_') : value) ?? '';
  };
  const filled = write(partsOfForm(form), put);
  return isWhole ? filled : undefined;
}

/** The names of the blanks in an address. */
export function namesIn(form: AddressForm): string[] {
  const { path, query } = partsOfForm(form);
  return [...path, ...query.map(([, value]) => value)].flatMap(
    (part) => BLANK.exec(part)?.[1] ?? [],
  );
}

/** Only names that mean something. */
export const realNames = (names: string[]) => names.filter((name) => !MADE_UP.test(name));

/** The form that fits both, when only one part of them is different. That part becomes a blank. */
export function joinForm(form: AddressForm, address: string): AddressForm | undefined {
  const { path, query } = partsOfForm(form);
  const other = partsOf(new URL(address));
  if (query.length + other.query.length > 0 || path.length !== other.path.length) return undefined;
  const isNew = path.map((part, index) => !BLANK.test(part) && part !== other.path[index]);
  const isAlike = path.some((part, index) => part !== '' && part === other.path[index]);
  if (!isAlike || isNew.filter(Boolean).length !== 1) return undefined;
  const names = namesIn(form);
  const name = ['id', 'id2', 'id3', 'id4'].find((one) => !names.includes(one)) ?? 'last';
  return write({ path: path.map((part, index) => (isNew[index] ? `{${name}}` : part)), query });
}

/** Could be the same kind of page: as many parts, and how many of those are the same. */
export function likeness(form: AddressForm, address: string): number | undefined {
  const wanted = partsOfForm(form);
  const { path } = partsOf(new URL(address));
  if (wanted.path.length !== path.length) return undefined;
  return path.filter((part, index) => wanted.path[index] === part).length;
}
