import { key } from '@matcha/protocol';
import { z } from 'zod';
import { isSame } from './spots.ts';

/** Something you can press or fill in, by what it is and says. */
export const control = z.strictObject({
  role: z.string(),
  name: z.string(),
  /** Where it is, for when two of them say the same. */
  at: z.string().optional(),
  /** Several of them say the same and change together, like at the top and at the bottom. */
  copies: z.literal(true).optional(),
});
export type Control = z.output<typeof control>;

/**
 * One thing to do. Its words are fixed text with blanks, like everything else here: `{}` is the
 * value that is wanted, and `{title}` is what another blank says now.
 */
export const step = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('click'), on: control }),
  z.strictObject({
    do: z.literal('type'),
    on: control,
    text: z.string(),
    enter: z.boolean().default(false),
  }),
  z.strictObject({ do: z.literal('choose'), on: control, option: z.string() }),
  z.strictObject({ do: z.literal('press'), key }),
  z.strictObject({ do: z.literal('go'), to: z.string().regex(/^\/(?![/\\])/) }),
]);
export type Step = z.output<typeof step>;

/** How to change a blank. Without `to` it works for any value: the steps put in the one you want. */
export const move = z.strictObject({
  from: z.string().optional(),
  to: z.string().optional(),
  steps: z.array(step).min(1).max(12),
});
export type Move = z.output<typeof move>;

/** Shorter values would match parts of ordinary words. */
const SHORTEST = 3;
const WANTED = '{}';

/** Turns what someone did once into something that can be done again, with other values. */
export function moveFrom(
  done: Step[],
  { from, to, known }: { from: string; to: string; known: Record<string, string> },
): Move | undefined {
  // Going back to look at the result is not a part of it.
  const steps = done.slice(0, done.findLastIndex(({ do: what }) => what !== 'go') + 1);
  if (steps.length === 0 || steps.length > 12) return undefined;
  const others = Object.entries(known).filter(([, value]) => value.length >= SHORTEST);
  const words = (text: string): string => {
    if (isSame(text, to)) return WANTED;
    return others.reduce((all, [name, value]) => all.replaceAll(value, `{${name}}`), text);
  };
  const made: Step[] = [];
  for (const one of steps) {
    if (one.do === 'press') made.push(one);
    else if (one.do === 'go') made.push({ ...one, to: words(one.to) });
    else {
      const on = { ...one.on, name: words(one.on.name) };
      if (one.do === 'click') made.push({ ...one, on });
      else if (one.do === 'choose') made.push({ ...one, on, option: words(one.option) });
      else {
        // Anything else that was typed is someone's own words. Those are not kept.
        const text = words(one.text);
        if (!/^\{[a-z0-9_]*\}$/.test(text)) return undefined;
        made.push({ ...one, on, text });
      }
    }
  }
  return JSON.stringify(made).includes(WANTED) ? { steps: made } : { from, to, steps: made };
}

/** The move to use. One that was seen to go from here to there is better than one for any value. */
export const moveFor = (moves: Move[], from: string, to: string): Move | undefined =>
  moves.find((one) => one.to !== undefined && isSame(one.to, to) && isSame(one.from ?? '', from)) ??
  moves.find((one) => one.to === undefined);

/** The steps with every blank filled in. */
export function fillSteps(steps: Step[], wanted: string, known: Record<string, string>): Step[] {
  const words = (text: string) =>
    text.replaceAll(/\{([a-z][a-z0-9_]*)?\}/g, (all, name?: string) =>
      name === undefined ? wanted : (known[name] ?? all),
    );
  return steps.map((one) => {
    if (one.do === 'press') return one;
    if (one.do === 'go') return { ...one, to: encodeURI(words(one.to)) };
    const on = { ...one.on, name: words(one.on.name) };
    if (one.do === 'type') return { ...one, on, text: words(one.text) };
    return one.do === 'choose' ? { ...one, on, option: words(one.option) } : { ...one, on };
  });
}

/** The other blanks that these steps need to know. */
export const namesInSteps = (steps: Step[]): string[] =>
  [...JSON.stringify(steps).matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map(([, name]) => name ?? '');

/** In words, for the log and for when a step does not work: click button "Close issue". */
export function say(one: Step): string {
  if (one.do === 'press') return `press ${one.key}`;
  if (one.do === 'go') return `go ${one.to}`;
  return `${one.do} ${one.on.role}${one.on.name ? ` ${JSON.stringify(one.on.name)}` : ''}`;
}
