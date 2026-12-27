import { type Node, unquote, wordsIn } from './outline.ts';

/** Something on the page, and what it is inside of, from the inside out. */
export interface Placed {
  node: Node;
  around: Node[];
}

export const LONGEST_LABEL = 80;
/** What a page repeats: whatever is in one of these belongs together. */
const items = new Set(['listitem', 'row', 'article', 'option', 'treeitem']);

export const unquoted = (name: string) => unquote(name.trim()).replaceAll('\\"', '"');
export const ownName = ({ name, text }: Node) => unquoted(name) || text;
const isName = (text: string) => /\p{L}.*\p{L}/u.test(text);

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

const count = ({ children }: Node): number =>
  children.reduce((sum, child) => sum + count(child), 1);

const pageOf = (roots: Node[]): Node => ({
  ...{ role: '', name: '', marks: '', text: '', children: roots },
});

/** The ones with these words closest to them: in the same row, card or box. */
export function near<T extends Placed>(things: T[], words: string, roots: Node[]): T[] {
  const page = pageOf(roots);
  const sizes = things.map(({ around }) => {
    const box = [...around, page].find((one) => says(one, words));
    return box ? count(box) : Number.POSITIVE_INFINITY;
  });
  const least = Math.min(...sizes);
  return least === Number.POSITIVE_INFINITY ? [] : things.filter((_, at) => sizes[at] === least);
}

/** The roles on the way to the smallest part that says it, like row and then cell. */
function wayTo(node: Node, words: string): string[] {
  const inside = node.children.find((child) => says(child, words));
  return [node.role, ...(inside ? wayTo(inside, words) : [])];
}

/** Does it have a name of its own in the same place? Then it is another one of the same kind. */
const isLike = (node: Node, [role, ...way]: string[], but?: Node): boolean =>
  node !== but &&
  node.role === role &&
  (way.length === 0
    ? isName(ownName(node) || wordsIn(node))
    : node.children.some((child) => isLike(child, way, but)));

/**
 * The closest one is not always the right one. When the tea pot has no "Delete", the only one on the
 * page is the tea tin's. So the words have to be in the same row or card, or right before it, with
 * nothing else of that kind in between.
 */
export function belongs({ node, around }: Placed, words: string, roots: Node[]): boolean {
  const way = [node, ...around, pageOf(roots)];
  const at = way.findIndex((one) => says(one, words));
  const [box, own] = [way[at], way[at - 1]];
  if (!box || !own) return at === 0;
  const parts = box.children;
  const mine = parts.indexOf(own);
  const saying = [...parts.keys()].filter((one) => says(parts[one] as Node, words));
  // Then it is the name of the whole box.
  if (saying.length === 0) return true;
  if (items.has(box.role) || isOneOfMany(box, way[at + 1], words)) return true;
  return saying.some((one) => {
    const roles = wayTo(parts[one] as Node, words);
    if (isLike(own, roles, node)) return false;
    const isOther = (part: Node, index: number) => index !== one && isLike(part, roles);
    return one < mine
      ? !parts.slice(one, mine).some((part, index) => isOther(part, one + index))
      : !parts.some(isOther);
  });
}

/** Many sites build their lists out of plain boxes. Then the others look like this one. */
function isOneOfMany(box: Node, parent: Node | undefined, words: string): boolean {
  const roles = wayTo(box, words);
  return (
    roles.length > 1 &&
    (parent?.children ?? []).some((other) => other !== box && isLike(other, roles))
  );
}

const namesIn = (box: Node): string[] =>
  box.role.startsWith('/') ? [] : [ownName(box), ...box.children.flatMap(namesIn)];
const isShort = (words: string) => /\p{L}/u.test(words) && words.length <= LONGEST_LABEL;

/** What is only near this one, and not near the others. */
export function mark({ node, around }: Placed, others: Placed[]): string | undefined {
  const isShared = (box: Node) => others.some((one) => one.around.includes(box));
  const alone = around.slice(0, around.findIndex(isShared)).at(-1);
  const words = (alone ? namesIn(alone) : []).filter((one) => one && one !== ownName(node));
  return words.find(isShort);
}

/** What someone would say to tell which one this is: the first words in the smallest box around it. */
export function whereabouts({ node, around }: Placed): string | undefined {
  for (const box of around) {
    const words = namesIn(box).find((one) => one !== ownName(node) && isShort(one));
    if (words) return words;
  }
  return undefined;
}
