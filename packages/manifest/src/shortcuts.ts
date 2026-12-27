import { isList, type Path } from './fields.ts';
import { type Header, type Leaf, type Sending, type Sent, textsIn, withLeaves } from './sending.ts';

/** One thing to do on a site. Most are the same ones that `matcha do` has. */
export type Doing =
  | { do: 'go'; address: string }
  /** With a passkey, it answers the question that comes of it with the one of the login, or a new one. */
  | { do: 'click'; name: string; passkey?: 'mine' | 'new' }
  /** Fills in a field, picks from a list, or turns a switch on or off. */
  | { do: 'set'; name: string; value: string }
  | { do: 'key'; key: string }
  | { do: 'see'; text: string }
  | Asking
  | Sending
  /** Fills in something of the login itself. */
  | { do: 'own'; name: string; what: Own; length?: number }
  /** Steps for what only shows up sometimes. */
  | { do: 'maybe'; steps: Doing[] }
  /** Goes on when it is back from this other site, and lets it do there what it wants. */
  | { do: 'via'; site: string };

/** What a login has, or what is made for it. Whoever runs the steps never sees the secret ones. */
export type Own = 'email' | 'username' | 'password' | 'code' | 'new password' | 'code from email';

/** Asks the site for data, without a page. What it reads, the steps after it can use. */
export interface Asking {
  do: 'get';
  address: string;
  /** What to read from the answer, and where that is in there. */
  fields: Record<string, Path>;
  headers: Record<string, Header>;
}

/** A name for something that takes several steps. What is different each time is a blank, like {text}. */
export interface Shortcut {
  name: string;
  /** What the comment above it says. It is for whoever fills in the blanks. */
  about?: string;
  steps: Doing[];
}

const BLANK = /\{([a-z]\w*)\}/gi;

/** Does it get something back that the steps after it can use? */
export const isAsking = (step: { do: string }): step is Asking | Sending =>
  step.do === 'get' || step.do === 'send';

/** Every text in a step that can have blanks in it. */
function textsOf(step: Doing): string[] {
  if (step.do === 'maybe') return step.steps.flatMap(textsOf);
  if (!isAsking(step)) {
    return Object.entries(step).flatMap(([key, text]) => (key === 'do' ? [] : [String(text)]));
  }
  return [
    step.address,
    ...(step.do === 'send' ? textsIn(step.body) : []),
    ...Object.values(step.fields).flatMap(textsOfPath),
  ];
}

const textsOfPath = (path: Path): string[] =>
  path.flatMap((part) => {
    if (typeof part === 'object') return 'any' in part ? part.any : [...part.its, part.is];
    return typeof part === 'string' ? part : [];
  });

/** What one of a list is looked for with. */
export const wantedIn = (fields: Asking['fields']): string[] =>
  Object.values(fields).flatMap((path) =>
    path.flatMap((part) => (typeof part === 'object' && 'is' in part ? part.is : [])),
  );

export const blanksOfText = (text: string): string[] =>
  [...text.matchAll(BLANK)].map(([, name = '']) => name);

/** Brackets mean something else in GraphQL, where spaces mean nothing. */
const GRAPHQL = /^\s*(?:(?:query|mutation|subscription|fragment)\b|\{\s*\w+\s*[({])/;

/** What someone has sent, so that nothing in it is taken for a blank. Undefined when that can't be. */
export function withBlanksApart(sent: Sent): Sent | undefined {
  const safe = withLeaves(sent, (one) =>
    typeof one === 'string' && GRAPHQL.test(one) ? one.replaceAll(BLANK, '{ $1 }') : one,
  );
  return textsIn(safe).some((text) => blanksOfText(text).length > 0) ? undefined : safe;
}

export const blanksIn = (step: Doing): string[] => textsOf(step).flatMap(blanksOfText);

/** The names of its blanks, in the order in which they are needed. Not those that a step before reads. */
export function blanksOf({ steps }: Pick<Shortcut, 'steps'>): string[] {
  const read = new Set<string>();
  const blanks = new Set<string>();
  for (const step of steps) {
    for (const name of blanksIn(step)) if (!read.has(name)) blanks.add(name);
    if (isAsking(step)) for (const name of Object.keys(step.fields)) read.add(name);
  }
  return [...blanks];
}

/** A blank that a list was read for, so that nobody can say what goes in there. */
export function unclearIn(steps: Doing[]): string | undefined {
  const lists = new Map<string, boolean>();
  for (const step of steps) {
    const unclear = blanksIn(step).find((name) => lists.get(name));
    if (unclear) return unclear;
    if (!isAsking(step)) continue;
    for (const [name, path] of Object.entries(step.fields)) lists.set(name, isList(path));
  }
  return undefined;
}

/** The way to type it: "message person=… text=…". */
export const usageOf = (shortcut: Shortcut): string =>
  [shortcut.name, ...blanksOf(shortcut).map((blank) => `${blank}=…`)].join(' ');

/** Puts values in the blanks. What is put in is never looked at again, so it can hold no blank itself. */
export function filled(step: Doing, values: Record<string, string>): Doing {
  const put = (text: string, say = (value: string, _at: number) => value) =>
    text.replaceAll(BLANK, (all, name: string, at: number) =>
      Object.hasOwn(values, name) ? say(values[name] ?? '', at) : all,
    );
  // What an address begins with is an address itself. After that it is one part of it.
  const inAddress = (value: string, at: number) => (at === 0 ? value : encodeURIComponent(value));
  const inPath = (path: Path) =>
    path.map((part) => {
      if (typeof part !== 'object') return typeof part === 'string' ? put(part) : part;
      return 'any' in part
        ? { any: put(part.any) }
        : { its: part.its.map((one) => put(one)), is: put(part.is) };
    });
  switch (step.do) {
    case 'go':
      return { ...step, address: put(step.address, inAddress) };
    case 'get':
    case 'send': {
      const fields = Object.entries(step.fields).map(([name, path]) => [name, inPath(path)]);
      const next = {
        address: put(step.address, inAddress),
        fields: Object.fromEntries(fields),
      };
      if (step.do === 'get' || step.body === undefined) return { ...step, ...next };
      const inLeaf = (one: Leaf): Sent => {
        if (typeof one === 'string') return put(one);
        return typeof one === 'object' && one !== null && 'number' in one
          ? { number: put(one.number) }
          : one;
      };
      return { ...step, ...next, body: withLeaves(step.body, inLeaf) };
    }
    case 'click':
    case 'own':
      return { ...step, name: put(step.name) };
    case 'maybe':
      return { ...step, steps: step.steps.map((one) => filled(one, values)) };
    case 'via':
      return step;
    case 'set':
      return { ...step, name: put(step.name), value: put(step.value) };
    case 'key':
      return { ...step, key: put(step.key) };
    case 'see':
      return { ...step, text: put(step.text) };
  }
}
