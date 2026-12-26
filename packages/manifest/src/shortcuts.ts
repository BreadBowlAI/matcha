/** One thing to do on a site. These are the same ones that `matcha do` has. */
export type Doing =
  | { do: 'go'; address: string }
  | { do: 'click'; name: string }
  /** Fills in a field, picks from a list, or turns a switch on or off. */
  | { do: 'set'; name: string; value: string }
  | { do: 'key'; key: string }
  | { do: 'see'; text: string };

/** A name for something that takes several steps. What is different each time is a blank, like {text}. */
export interface Shortcut {
  name: string;
  /** What the comment above it says. It is for whoever fills in the blanks. */
  about?: string;
  steps: Doing[];
}

const BLANK = /\{([a-z]\w*)\}/gi;

const textsOf = (step: Doing): string[] =>
  Object.entries(step).flatMap(([key, text]) => (key === 'do' ? [] : [text]));

/** The names of its blanks, in the order in which they are needed. */
export const blanksOf = ({ steps }: Pick<Shortcut, 'steps'>): string[] => [
  ...new Set(
    steps
      .flatMap(textsOf)
      .flatMap((text) => [...text.matchAll(BLANK)].map(([, name = '']) => name)),
  ),
];

/** The way to type it: "message person=… text=…". */
export const usageOf = (shortcut: Shortcut): string =>
  [shortcut.name, ...blanksOf(shortcut).map((blank) => `${blank}=…`)].join(' ');

/** Puts values in the blanks. What is put in is never looked at again, so it can hold no blank itself. */
export function filled({ steps }: Shortcut, values: Record<string, string>): Doing[] {
  const put = (text: string, isAddress: boolean) =>
    text.replaceAll(BLANK, (all, name: string) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (value === undefined) return all;
      return isAddress ? encodeURIComponent(value) : value;
    });
  return steps.map((step) => {
    const parts = Object.entries(step).map(([key, text]) => [
      key,
      key === 'do' ? text : put(text, key === 'address'),
    ]);
    return Object.fromEntries(parts) as Doing;
  });
}
