import { isAddress, MatchaError } from '@matcha/protocol';
import { actionable, isHint, type Node, readOutline, unquote, wordsIn } from './outline.ts';

/** `click` looks for something to press, and `set` for something that holds a value. */
export type Use = 'click' | 'set';

/** Where to look for a name. */
export interface Scope {
  /** These refs can't be meant. */
  not?: readonly string[];
  /** Only what is inside of the thing with this ref. */
  inside?: string | undefined;
}

export type Named =
  /** `as` is what the page calls it, when that is not what was asked for. */
  | { ref: string; as?: string }
  /** Several are called that. Each with words that are only near that one, and also as refs. */
  | { many: string[]; refs: string[] }
  /** It is there, but it can't be used right now. */
  | { off: true }
  /**
   * Nothing is called that. These come close. Or it is there, but only as words on the page, or as the
   * name of a group, with these choices in it.
   */
  | { close: string[]; words?: string | undefined; choices?: string[] | undefined };

interface Thing {
  node: Node;
  /** What it is inside of, from the inside out. */
  around: Node[];
  ref: string;
  name: string;
  /** The words right before it, if they could be about it. */
  label: string;
  /** What it shows while it is empty. */
  hint: string;
  /** The head of the column that it is in. */
  column: string;
}

const REF = /\[ref=((?:f\d+)?e\d+)\]/;
export const isRef = (text: string) => /^(f\d+)?e\d+$/.test(text);
export const isTab = (text: string) => /^t\d+$/.test(text);
/** A chart or a map has no place in the text of a page, so it only has a number. */
export const isDrawing = (text: string) => /^d\d+$/.test(text);
/** A secret that is hidden and has no name yet, so it only has a number. */
export const isHidden = (text: string) => /^h\d+$/.test(text);

/** A secret can be written where it is needed, like `[secret: github]`. That takes a name. */
export function checkNamed(...texts: string[]): void {
  const number = /\[hidden (h\d+):/.exec(texts.join('\n'))?.[1];
  if (!number) return;
  throw new MatchaError('BAD_INPUT', `${number} has no name yet. Save it, and then use that.`, {
    next: `secret save ${number} <name>`,
  });
}

export const noTab = (tab: string) =>
  !isTab(tab) && isAddress(tab)
    ? new MatchaError('BAD_INPUT', `This takes a tab, like t1, and ${tab} is an address.`, {
        next: `open ${tab}`,
      })
    : new MatchaError('NOT_FOUND', `There is no tab ${tab}.`, { next: 'status' });

const fields = new Set('textbox searchbox combobox spinbutton slider listbox'.split(' '));
const tables = new Set(['table', 'grid', 'treegrid']);
const cells = new Set(['cell', 'gridcell', 'rowheader', 'columnheader']);
const holders = new Set([...fields, 'checkbox', 'switch', 'menuitemcheckbox', 'radio']);
const groups = new Set(['group', 'radiogroup']);
const picks = new Set(['checkbox', 'switch', 'radio']);
const choices = new Set('option menuitem menuitemcheckbox menuitemradio treeitem'.split(' '));
const LONGEST_LABEL = 80;
const MOST_CLOSE = 5;
/** "Sub" comes close to "Subjects". */
const SHORTEST_START = 3;

/**
 * Capitals, icons and the "*" of a field that must be filled in don't matter, and neither does
 * the word "required" after it. "first_name" is fine.
 */
function plain(text: string): string {
  const words = text.toLowerCase().replaceAll('_', ' ').replaceAll(/\s+/g, ' ').trim();
  const bare = words.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '') || words;
  return bare.replace(/(?<=[\p{L}\p{N})])[^\p{L}\p{N})]+\(?(required|optional)\)?$/u, '');
}

/** "Cart" is also "Cart, 2 items" and "Cart (2)". But "Delete" is never "Delete account". */
const COUNT = /^\s*([,:([|·•–—-]|\d[\d.,]*\s?[km]?$)/i;

function likeness(name: string, called: string): 0 | 1 | 2 {
  const [has, wanted] = [plain(name), plain(called)];
  if (!has || !wanted) return 0;
  if (has === wanted) return 2;
  return has.startsWith(wanted) && COUNT.test(has.slice(wanted.length)) ? 1 : 0;
}

const startsWith = (name: string, called: string) => {
  const [has, wanted] = [plain(name), plain(called)];
  return (
    wanted !== '' && has.startsWith(wanted) && !/^[\p{L}\p{N}]/u.test(has.slice(wanted.length))
  );
};

/** From here on it is the thing's own name that fits. */
const OWN = 4;
const IN_COLUMN = 3;

/**
 * How well this is what someone means. Best is its own name. The boxes to filter a table by are
 * often all called "Search", or nothing at all, but each has a column. Many forms never say that
 * the words before a field belong to it, and some give a field a whole sentence as its name.
 * Pressing takes more care than filling in: "Delete" is not "Delete account".
 */
function fit({ node, name, label, hint, column }: Thing, called: string, use: Use): number {
  const own = likeness(name, called);
  if (own > 0) return own + OWN - 1;
  if (use !== 'set') return !fields.has(node.role) && isPartOf(node, called) ? 1 : 0;
  if (fields.has(node.role)) {
    if (likeness(column, called) > 0) return IN_COLUMN;
    if (likeness(label, called) === 2 || likeness(hint, called) === 2) return 2;
  }
  return startsWith(name, called) || isOneOf(name, called) ? 1 : 0;
}

/** "Subject" for "Subjects", and the other way round. */
function isOneOf(name: string, called: string): boolean {
  const [has, wanted] = [plain(name), plain(called)];
  return wanted !== '' && (has === `${wanted}s` || wanted === `${has}s`);
}

/** A card is one big link, but people call it by its title: a whole line in it, word for word. */
const isPartOf = (node: Node, called: string): boolean =>
  node.children.some(
    (child) =>
      child.role !== '/url' &&
      (likeness(ownName(child), called) === 2 ||
        likeness(wordsIn(child), called) === 2 ||
        isPartOf(child, called)),
  );

/** The one in a list that someone means: "33.8 oz" can be "33.8 oz  $49.00 (553 left)". */
export function pickFrom(options: string[], called: string): string | undefined {
  const ways = [
    (one: string) => one.trim() === called.trim(),
    (one: string) => plain(one) === plain(called),
    (one: string) => startsWith(one, called),
    (one: string) => ` ${plain(one)} `.includes(` ${plain(called)} `),
  ];
  for (const isIt of ways) {
    const found = [...new Set(options.filter(isIt))];
    if (found.length > 0) return found.length === 1 ? found[0] : undefined;
  }
  return undefined;
}

const unquoted = (name: string) => unquote(name.trim()).replaceAll('\\"', '"');
const ownName = ({ name, text }: Node) => unquoted(name) || text;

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

const holds = ({ children }: Node, roles: Set<string>): boolean =>
  children.some((child) => roles.has(child.role) || holds(child, roles));

/**
 * What says the name of a column. Some heads have a box to filter by in them, and what is typed
 * there is not the name. A click has to land on the name too, and not in that box.
 */
function titleOf(head: Node): Node | undefined {
  if (!holds(head, fields)) return ownName(head) ? head : undefined;
  for (const child of head.children) {
    if (fields.has(child.role)) continue;
    const title = titleOf(child);
    if (title) return title;
  }
  return undefined;
}

/** The heads of the columns, if this is the row that has them. */
function headsIn(row: Node[]): string[] | undefined {
  const heads = row.map((cell) => (cell.role === 'columnheader' ? titleOf(cell) : undefined));
  const named = heads.filter((head) => head !== undefined);
  return named.length * 2 > row.length
    ? heads.map((head) => (head ? head.text || ownName(head) : ''))
    : undefined;
}

/** Everything that has a ref, in the order of the page. */
function thingsIn(roots: Node[]): Thing[] {
  const things: Thing[] = [];
  let before = '';
  let label = '';
  const visit = (node: Node, around: Node[], table: { heads: string[] }, column = '') => {
    const title = node.role === 'columnheader' ? titleOf(node) : undefined;
    const ref = REF.exec((title ?? node).marks)?.[1];
    // Many forms write "Your name" next to a field, and never say that the two belong together.
    // And what is typed in a field is not its name.
    const own = fields.has(node.role)
      ? unquoted(node.name) || before
      : ownName(title ?? node) || wordsIn(node);
    const hint = node.children.find(isHint)?.text ?? '';
    if (ref) things.push({ node, around, ref, name: own, label, hint, column });
    const words = ownName(node);
    if (actionable.has(node.role)) before = '';
    else if (words) before = words.length <= LONGEST_LABEL ? words : '';
    // A heading is about everything under it, and not only about the first field.
    if (words || before === '') label = node.role === 'heading' ? '' : before;
    const inside = [node, ...around];
    const row = node.role === 'row' ? node.children.filter(({ role }) => cells.has(role)) : [];
    if (row.length > 0) table.heads = headsIn(row) ?? table.heads;
    const within = tables.has(node.role) ? { heads: [] } : table;
    for (const child of node.children) {
      const at = table.heads.length === row.length ? row.indexOf(child) : -1;
      visit(child, inside, within, at < 0 ? column : table.heads[at]);
    }
  };
  for (const node of roots) visit(node, [], { heads: [] });
  return things;
}

const buttons = new Set([...actionable].filter((role) => !fields.has(role)));
/** Many tables sort when you press the head of a column, and few say so. */
const isPressed = (node: Node) =>
  actionable.has(node.role) || (node.role === 'columnheader' && !holds(node, buttons));
const isMadeToPress = ({ role, marks }: Node) =>
  actionable.has(role) || marks.includes('[cursor=pointer]');
const suits = ({ node }: Thing, use: Use) =>
  use === 'set' ? holders.has(node.role) : isPressed(node) || isMadeToPress(node);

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
  const inside = (box: Node): string[] =>
    box.role.startsWith('/') ? [] : [ownName(box), ...box.children.flatMap(inside)];
  const words = (alone ? inside(alone) : []).filter((one) => one && one !== ownName(node));
  return words.find((one) => /\p{L}/u.test(one) && one.length <= LONGEST_LABEL);
}

/** What can be picked in a list that is open. A row that holds a button is not one of them. */
function choicesIn(things: Thing[]): Thing[] {
  const pressed = things.filter((one) => suits(one, 'click') && !fields.has(one.node.role));
  const isAround = ({ node }: Thing) => pressed.some(({ around }) => around.includes(node));
  return pressed.filter((one) => choices.has(one.node.role) || !isAround(one));
}

/**
 * Finds what someone calls by its name, as "look" shows it. "Tea pot > Add to cart" is the one
 * near those words. It never guesses: pressing the wrong thing is worse than asking again. `pick`
 * is for a list that is open. When its choice is not there, `close` has all that are.
 */
export function findNamed(
  outline: string,
  called: string,
  use: Use | 'pick',
  { not = [], inside }: Scope = {},
): Named {
  const roots = readOutline(outline);
  const things = thingsIn(roots);
  if (isRef(called) && use !== 'pick')
    return things.some(({ ref }) => ref === called) ? { ref: called } : { close: [] };
  const left = new Set(not);
  const isHere = ({ ref, around }: Thing) =>
    !left.has(ref) &&
    (inside === undefined || around.some(({ marks }) => REF.exec(marks)?.[1] === inside));
  return use === 'pick'
    ? findChoice(choicesIn(things.filter(isHere)), called)
    : findThing(roots, things, called, use, isHere);
}

/** A part of its name is enough, if only one has it: "33.8 oz" for "33.8 oz $49.00 (5 left)". */
function findChoice(all: Thing[], called: string): Named {
  const names = all.map(({ name }) => name).filter(Boolean);
  const wanted = pickFrom(names, called);
  let found = all.filter(({ name }) => name === wanted);
  const real = found.filter(({ node }) => choices.has(node.role));
  if (real.length > 0) found = real;
  const ready = found.filter(isReady);
  const [first, ...others] = ready;
  if (!first) return found.length > 0 ? { off: true } : { close: [...new Set(names)] };
  const refs = ready.map(({ ref }) => ref);
  if (others.length > 0) return { many: refs, refs };
  return { ref: first.ref, ...(plain(first.name) !== plain(called) && { as: first.name }) };
}

/** It is not switched off, and people can see it. */
const isReady = ({ node, around }: Thing) =>
  !node.marks.includes('[disabled]') &&
  ![node, ...around].some(({ marks }) => marks.includes('[aria-hidden]'));

function findThing(
  roots: Node[],
  things: Thing[],
  called: string,
  use: Use,
  isHere: (one: Thing) => boolean,
): Named {
  const words = called.split(/\s+>\s+/);
  const target = words.at(-1) ?? '';
  let useful = things.filter((one) => suits(one, use) && isHere(one));
  // Any head of a column can be pressed, but a button that is called that is a better guess.
  const sure = useful.filter(({ node }) => isMadeToPress(node) && !fields.has(node.role));
  if (use === 'click' && sure.some((one) => fit(one, target, use) >= OWN)) useful = sure;
  const alike = useful.map((one) => fit(one, target, use));
  const best = Math.max(0, ...alike);
  let found = best > 0 ? useful.filter((_, at) => alike[at] === best) : [];
  // What has a role of its own is meant more often than a box that happens to be clickable.
  const real = found.filter(({ node }) => isPressed(node));
  if (real.length > 0) found = real;
  found = found.filter(({ around }) => !found.some(({ node }) => around.includes(node)));
  for (const one of words.slice(0, -1).toReversed()) found = near(found, one, roots);
  const ready = found.filter(isReady);
  if (found.length > 0 && ready.length === 0) return { off: true };
  const [first, ...others] = ready;
  if (!first) {
    const [only, ...more] = things.filter(
      ({ node, name }) => node.children.length === 0 && likeness(name, target) === 2,
    );
    const close = closeTo(target, useful);
    if (use === 'set') {
      const isIn = ({ around }: Thing) =>
        around.some(({ role, name }) => groups.has(role) && likeness(name, target) === 2);
      const inside = things.filter((one) => picks.has(one.node.role) && isIn(one));
      return { close, ...(inside.length > 0 && { choices: inside.map(({ name }) => name) }) };
    }
    return only && more.length === 0 ? { close, words: only.ref } : { close };
  }
  // A picture and a title often lead to the same page.
  const url = urlOf(first.node);
  if (others.every(({ node }) => url !== undefined && urlOf(node) === url)) {
    return { ref: first.ref, ...(best < IN_COLUMN && first.name && { as: first.name }) };
  }
  const marks = ready.map((one) => mark(one, without(ready, one)));
  // Words that several have near them tell nobody which one is meant.
  const isOwn = (words: string) => marks.filter((other) => other === words).length === 1;
  return {
    many: ready.map(({ ref }, at) => {
      const words = marks[at];
      return words && isOwn(words) ? `${words} > ${target}` : ref;
    }),
    refs: ready.map(({ ref }) => ref),
  };
}

const without = <T>(all: T[], one: T) => all.filter((other) => other !== one);

function closeTo(target: string, things: Thing[]): string[] {
  const wanted = plain(target).split(' ');
  const scored = things.flatMap(({ name }) => {
    const words = plain(name).split(' ');
    const isLike = (one: string, other: string) =>
      one === other || (other.length >= SHORTEST_START && one.startsWith(other));
    const isIn = (word: string) => words.some((one) => isLike(one, word) || isLike(word, one));
    const same = wanted.filter(isIn).length;
    return same > 0 && name.length <= LONGEST_LABEL ? [{ name, same }] : [];
  });
  const names = scored.toSorted((a, b) => b.same - a.same).map(({ name }) => name);
  return [...new Set(names)].slice(0, MOST_CLOSE);
}
