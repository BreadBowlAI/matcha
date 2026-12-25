import { Page, type Piece } from '../src/index.ts';

/**
 * A page written as a tree: ['p.price', '$4'] or ['ul', ['li', 'One'], ['li', 'Two']].
 * "a->/x" is a link, "button on" is a switch, "label choice" is one of a group, and
 * "form filled=Dark" is a group where Dark is picked.
 */
export type Tree = [name: string, ...inside: (string | Tree)[]];

export function pageOf(address: string, ...trees: Tree[]): Page {
  const pieces: Piece[] = [];
  let before: string | undefined;
  const wordsIn = (tree: Tree): string =>
    tree
      .slice(1)
      .map((one) => (typeof one === 'string' ? one : wordsIn(one as Tree)))
      .join(' ');
  const add = (tree: Tree, around: number, nth: number, inChoice = false) => {
    const [label] = tree;
    const [, name = '', link, state, one, filled] =
      /^(.*?)(?:->(\S+))?(?: (on|off))?( choice)?(?: filled=(\S+))?$/.exec(label) ?? [];
    const isChoice = inChoice || one !== undefined;
    const at = pieces.length;
    const text = wordsIn(tree);
    pieces.push({
      ...{ name, in: around, nth },
      ...(text && { text }),
      ...(before && { before }),
      ...(link && { link: new URL(link, address).href }),
      ...(state && { state: state as 'on' | 'off' }),
      ...(isChoice && { choice: true as const }),
      ...(filled && { filled: filled.replaceAll('_', ' ') }),
    });
    const count = new Map<string, number>();
    for (const one of tree.slice(1)) {
      if (typeof one === 'string') before = one;
      else {
        const tag = /^[\w-]+/.exec(one[0])?.[0] ?? '';
        count.set(tag, (count.get(tag) ?? 0) + 1);
        add(one as Tree, at, count.get(tag) ?? 1, isChoice);
      }
    }
  };
  for (const [index, tree] of trees.entries()) add(tree, -1, index + 1);
  return new Page(address, pieces);
}
