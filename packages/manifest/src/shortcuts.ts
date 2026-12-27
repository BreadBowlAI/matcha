import { isList, type Path } from './fields.ts';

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
/** Always the same, or what is in a cookie. Many sites want to see one of theirs twice. */
export type Header = string | { cookie: string };

/** A name for something that takes several steps. What is different each time is a blank, like {text}. */
export interface Shortcut {
  name: string;
  /** What the comment above it says. It is for whoever fills in the blanks. */
  about?: string;
  steps: Doing[];
}

const BLANK = /\{([a-z]\w*)\}/gi;

/** Every text in a step that can have blanks in it. */
function textsOf(step: Doing): string[] {
  if (step.do === 'maybe') return step.steps.flatMap(textsOf);
  if (step.do !== 'get') {
    return Object.entries(step).flatMap(([key, text]) => (key === 'do' ? [] : [String(text)]));
  }
  const parts = Object.values(step.fields).flat();
  return [
    step.address,
    ...parts.flatMap((part) => (typeof part === 'object' ? part.any : part)),
  ].filter((text) => typeof text === 'string');
}

export const blanksIn = (step: Doing): string[] =>
  textsOf(step).flatMap((text) => [...text.matchAll(BLANK)].map(([, name = '']) => name));

/** The names of its blanks, in the order in which they are needed. Not those that a step before reads. */
export function blanksOf({ steps }: Pick<Shortcut, 'steps'>): string[] {
  const read = new Set<string>();
  const blanks = new Set<string>();
  for (const step of steps) {
    for (const name of blanksIn(step)) if (!read.has(name)) blanks.add(name);
    if (step.do === 'get') for (const name of Object.keys(step.fields)) read.add(name);
  }
  return [...blanks];
}

/** A blank that a list was read for, so that nobody can say what goes in there. */
export function unclearIn(steps: Doing[]): string | undefined {
  const lists = new Map<string, boolean>();
  for (const step of steps) {
    const unclear = blanksIn(step).find((name) => lists.get(name));
    if (unclear) return unclear;
    if (step.do !== 'get') continue;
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
  switch (step.do) {
    case 'go':
      return { ...step, address: put(step.address, inAddress) };
    case 'get': {
      const fill = (path: Path) =>
        path.map((part) => {
          if (typeof part === 'object') return { any: put(part.any) };
          return typeof part === 'string' ? put(part) : part;
        });
      const fields = Object.entries(step.fields).map(([name, path]) => [name, fill(path)]);
      return {
        ...step,
        address: put(step.address, inAddress),
        fields: Object.fromEntries(fields),
      };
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
