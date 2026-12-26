import { SHORTEST_SECRET, shapes, type ToHide, tokens, writtenAs } from './hide.ts';

/** A part of one of the texts, to cover in a picture. */
export interface Spot {
  /** What the secret is called. */
  name: string;
  /** Which text. */
  at: number;
  from: number;
  to: number;
}

/**
 * Where secrets show in the texts of a picture, which follow each other on the screen. Unlike `hide`,
 * this also finds one that is spread over several texts, or drawn in capitals or in small groups: to
 * whoever looks at a picture that is all the same.
 */
export function spotsIn(texts: string[], secrets: ToHide[]): Spot[] {
  const spots: Spot[] = [];
  const { all, spotsOf } = joined(texts, '');
  const { letters, places } = lettersIn(all);
  for (const { name, value } of secrets) {
    if (value.length < SHORTEST_SECRET) continue;
    for (const way of new Set(writtenAs(value).map((one) => lettersIn(one).letters))) {
      if (way.length < SHORTEST_SECRET) continue;
      for (let at = letters.indexOf(way); at >= 0; at = letters.indexOf(way, at + 1)) {
        spots.push(...spotsOf(name, places[at] ?? 0, (places[at + way.length - 1] ?? 0) + 1));
      }
    }
  }
  // Code on a page often has a colour for each word, and that puts one line in many texts. But most
  // texts have nothing to do with the next one.
  for (const { all, spotsOf } of [joined(texts, ''), joined(texts, '\n')]) {
    for (const [label, pattern] of shapes) {
      for (const { 0: found, index } of all.matchAll(pattern)) {
        spots.push(...spotsOf(label, index, index + found.length));
      }
    }
    for (const pattern of tokens) {
      for (const { 0: found, 1: before = '', index } of all.matchAll(pattern)) {
        spots.push(...spotsOf(CALLED_TOKEN, index + before.length, index + found.length));
      }
    }
  }
  // Most are found both ways.
  return [...new Map(spots.map((spot) => [JSON.stringify(spot), spot])).values()];
}

/** What to call something that has no name of its own. */
export const CALLED_TOKEN = 'something called a token or password';

/** All of the texts after each other, and the way back from a place in there. */
function joined(texts: string[], glue: string) {
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    starts.push(length);
    length += text.length + glue.length;
  }
  const spotsOf = (name: string, from: number, to: number): Spot[] => {
    const found: Spot[] = [];
    for (let at = lastUpTo(starts, from); at < texts.length; at++) {
      const start = starts[at] ?? 0;
      if (start >= to) break;
      const end = Math.min(to - start, texts[at]?.length ?? 0);
      if (end > from - start) found.push({ name, at, from: Math.max(0, from - start), to: end });
    }
    return found;
  };
  return { all: texts.join(glue), spotsOf };
}

/** The last one that is not after this. They go up. */
function lastUpTo(numbers: number[], most: number): number {
  let [low, high] = [0, numbers.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((numbers[middle] ?? 0) <= most) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Only what can be seen, all in small letters, and where each letter came from. */
function lettersIn(text: string): { letters: string; places: number[] } {
  const places: number[] = [];
  const parts: string[] = [];
  for (const { 0: part, index } of text.matchAll(/[^\s\p{Cc}\p{Cf}]+/gu)) {
    const small = part.toLowerCase();
    // A few letters get longer when they are made small. They are in no secret.
    parts.push(small.length === part.length ? small : part);
    for (let at = 0; at < part.length; at++) places.push(index + at);
  }
  return { letters: parts.join(''), places };
}
