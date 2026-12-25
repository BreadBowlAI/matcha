import { actionable, type Node, readOutline, unquote } from './outline.ts';

/** `click` looks for something to press, and `set` for something that holds a value. */
export type Use = 'click' | 'set';

export type Named =
  | { ref: string }
  /** Several are called that. Each with words that are only near that one. */
  | { many: string[] }
  /** It is there, but it can't be used right now. */
  | { off: true }
  /** Nothing is called that. These come close. */
  | { close: string[] };

interface Thing {
  node: Node;
  /** What it is inside of, from the inside out. */
  around: Node[];
  ref: string;
  name: string;
}

const REF = /\[ref=((?:f\d+)?e\d+)\]/;
export const isRef = (text: string) => /^(f\d+)?e\d+$/.test(text);

const fields = new Set('textbox searchbox combobox spinbutton slider listbox'.split(' '));
const holders = new Set([...fields, 'checkbox', 'switch', 'menuitemcheckbox', 'radio']);
const LONGEST_LABEL = 80;
const MOST_CLOSE = 5;

/** Capitals, icons and the "*" of a field that must be filled in don't matter. "first_name" is fine. */
function plain(text: string): string {
  const words = text.toLowerCase().replaceAll('_', ' ').replaceAll(/\s+/g, ' ').trim();
  return words.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '') || words;
}

/** "Cart" is also "Cart, 2 items" and "Cart (2)". But "Delete" is never "Delete account". */
const COUNT = /^\s*([,:([|·•–—-]|\d[\d.,]*\s?[km]?$)/i;

function likeness(name: string, called: string): 0 | 1 | 2 {
  const [has, wanted] = [plain(name), plain(called)];
  if (!has || !wanted) return 0;
  if (has === wanted) return 2;
  return has.startsWith(wanted) && COUNT.test(has.slice(wanted.length)) ? 1 : 0;
}

const ownName = ({ name, text }: Node) => unquote(name.trim()).replaceAll('\\"', '"') || text;
function wordsIn(node: Node): string {
  const known = said.get(node);
  if (known !== undefined) return known;
  const inside = node.children.filter(({ role }) => role !== '/url').map(wordsIn);
  const words = [ownName(node), ...inside].filter(Boolean).join(' ');
  said.set(node, words);
  return words;
}
/** Big pages are asked the same thing many times. */
const said = new WeakMap<Node, string>();

/** Are these whole words in there? */
function says(node: Node, words: string): boolean {
  const flat = (text: string) =>
    text
      .toLowerCase()
      .replaceAll(/[_\s]+/g, ' ')
      .trim();
  const [all, wanted] = [flat(wordsIn(node)), flat(words)];
  for (let at = all.indexOf(wanted); at >= 0 && wanted; at = all.indexOf(wanted, at + 1)) {
    const goesOn = (one = '', other = '') => /[\p{L}\p{N}]{2}/u.test(one + other);
    const end = at + wanted.length;
    if (!goesOn(all[at - 1], wanted[0]) && !goesOn(wanted.at(-1), all[end])) return true;
  }
  return false;
}
const urlOf = ({ children }: Node) => children.find(({ role }) => role === '/url')?.text;
const count = ({ children }: Node): number =>
  children.reduce((sum, child) => sum + count(child), 1);

/** Everything that has a ref, in the order of the page. */
function thingsIn(roots: Node[]): Thing[] {
  const things: Thing[] = [];
  let before = '';
  const visit = (node: Node, around: Node[]) => {
    const ref = REF.exec(node.marks)?.[1];
    // Many forms write "Your name" next to a field, and never say that the two belong together.
    const own = ownName(node) || (fields.has(node.role) ? before : wordsIn(node));
    if (ref) things.push({ node, around, ref, name: own });
    const words = ownName(node);
    if (actionable.has(node.role)) before = '';
    else if (words) before = words.length <= LONGEST_LABEL ? words : '';
    for (const child of node.children) visit(child, [node, ...around]);
  };
  for (const node of roots) visit(node, []);
  return things;
}

const suits = ({ node }: Thing, use: Use) =>
  use === 'set'
    ? holders.has(node.role)
    : actionable.has(node.role) || node.marks.includes('[cursor=pointer]');

/** The ones with these words closest to them: in the same row, card or box. */
function near(things: Thing[], words: string, roots: Node[]): Thing[] {
  const page: Node = { role: '', name: '', marks: '', text: '', children: roots };
  const sizes = things.map(({ around }) => {
    const box = [...around, page].find((one) => says(one, words));
    return box ? count(box) : Number.POSITIVE_INFINITY;
  });
  const least = Math.min(...sizes);
  return least === Number.POSITIVE_INFINITY ? [] : things.filter((_, at) => sizes[at] === least);
}

/** What is only near this one, and not near the others. */
function mark({ node, around }: Thing, others: Thing[]): string | undefined {
  const isShared = (box: Node) => others.some((one) => one.around.includes(box));
  const alone = around.slice(0, around.findIndex(isShared)).at(-1);
  const inside = (box: Node): string[] => [ownName(box), ...box.children.flatMap(inside)];
  const words = (alone ? inside(alone) : []).filter((one) => one && one !== ownName(node));
  return words.find((one) => /\p{L}/u.test(one) && one.length <= LONGEST_LABEL);
}

/**
 * Finds what someone calls by its name, as "look" shows it. "Tea pot > Add to cart" is the one
 * near those words. It never guesses: pressing the wrong thing is worse than asking again.
 */
export function findNamed(outline: string, called: string, use: Use): Named {
  const roots = readOutline(outline);
  const things = thingsIn(roots);
  if (isRef(called))
    return things.some(({ ref }) => ref === called) ? { ref: called } : { close: [] };
  const words = called.split(/\s+>\s+/);
  const target = words.at(-1) ?? '';
  const useful = things.filter((one) => suits(one, use));
  const alike = useful.map((one) => likeness(one.name, target));
  const best = Math.max(0, ...alike);
  let found = best > 0 ? useful.filter((_, at) => alike[at] === best) : [];
  // What has a role of its own is meant more often than a box that happens to be clickable.
  const real = found.filter(({ node }) => actionable.has(node.role));
  if (real.length > 0) found = real;
  found = found.filter(({ around }) => !found.some(({ node }) => around.includes(node)));
  for (const one of words.slice(0, -1).toReversed()) found = near(found, one, roots);
  const ready = found.filter(
    ({ node, around }) =>
      !node.marks.includes('[disabled]') &&
      ![node, ...around].some(({ marks }) => marks.includes('[aria-hidden]')),
  );
  if (found.length > 0 && ready.length === 0) return { off: true };
  const [first, ...others] = ready;
  if (!first) return { close: closeTo(target, useful) };
  // A picture and a title often lead to the same page.
  const url = urlOf(first.node);
  if (others.every(({ node }) => url !== undefined && urlOf(node) === url)) {
    return { ref: first.ref };
  }
  const named = ready.map((one) => mark(one, without(ready, one)) ?? one.ref);
  return { many: named.map((one) => (isRef(one) ? one : `${one} > ${target}`)) };
}

const without = <T>(all: T[], one: T) => all.filter((other) => other !== one);

function closeTo(target: string, things: Thing[]): string[] {
  const wanted = plain(target).split(' ');
  const scored = things.flatMap(({ name }) => {
    const words = plain(name).split(' ');
    const same = wanted.filter((word) => words.includes(word)).length;
    return same > 0 && name.length <= LONGEST_LABEL ? [{ name, same }] : [];
  });
  const names = scored.toSorted((a, b) => b.same - a.same).map(({ name }) => name);
  return [...new Set(names)].slice(0, MOST_CLOSE);
}
