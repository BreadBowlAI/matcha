import { isAddress, MatchaError } from '@matcha/protocol';
import {
  belongs,
  LONGEST_LABEL,
  mark,
  near,
  ownName,
  type Placed,
  unquoted,
  whereabouts,
} from './near.ts';
import { actionable, isHint, type Node, readOutline, wordsIn } from './outline.ts';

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
  /** It is there, but it can't be used right now. `isAway` when the page keeps the mouse from it. */
  | { off: true; isAway?: true }
  /**
   * Nothing is called that. These come close. Or it is there, but only as words on the page, or as the
   * name of a group, with these choices in it.
   */
  | {
      close: string[];
      words?: string | undefined;
      choices?: string[] | undefined;
      /** There is one, but it is not near the words that were asked for. This says where it is. */
      elsewhere?: string;
      /** These are no fields, but they can be pressed, and one could open what was asked for. */
      buttons?: string[] | undefined;
      /** All fields with a name that are here, when none of them comes close. */
      fields?: string[] | undefined;
    };

interface Thing extends Placed {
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

/**
 * What a page adds to a name without giving it another one: "Cart (2)", "Cart, 2 items", "33.8 oz $49.00
 * (553 left)". But "Delete" is never "Delete account", and "Paris" is not "Paris, Texas".
 */
const COUNT =
  /^\s*(?:[,:([|·•–—-]\s*|(?=\p{Sc}))\p{Sc}?\s*\d[\d.,]*[km]?(?![\p{L}\p{N}])|^\s*\d[\d.,]*\s?[km]?\+?$/iu;
/** The same for a screen reader: "Salary: activate to sort", "Docs (opens in a new tab)". */
const NOTE =
  /^[^\p{L}\p{N}]*(?:(?:activate|press|click|select) to sort\b.*|opens in (?:a )?new (?:tab|window)|current(?: page)?|selected)[^\p{L}\p{N}]*$/iu;

/**
 * Some fields have a whole sentence behind their name: "Comment, press / for more options". Less than that can
 * be what tells two fields from each other, like "Address, line 2".
 */
const SENTENCE = /^\s*[,:;([–—-]\s*(?:\S+\s+){3}\S/;
const isBeforeHint = (name: string, called: string) => {
  const [has, wanted] = [plain(name), plain(called)];
  return wanted !== '' && has.startsWith(wanted) && SENTENCE.test(has.slice(wanted.length));
};

const EQUALS = /=\s*$/;

function likeness(name: string, called: string): 0 | 1 | 2 {
  // Whoever asks for "x =" means exactly that, and not "x".
  if (EQUALS.test(called) && !EQUALS.test(name)) return 0;
  const [has, wanted] = [plain(name), plain(called)];
  if (!has || !wanted) return 0;
  if (has === wanted) return 2;
  const rest = has.startsWith(wanted) ? has.slice(wanted.length) : '';
  return COUNT.test(rest) || NOTE.test(rest) ? 1 : 0;
}

/** From here on it is the thing's own name that fits. */
const OWN = 4;
const IN_COLUMN = 3;

/**
 * How well this is what someone means. Best is its own name. The boxes to filter a table by are
 * often all called "Search", or nothing at all, but each has a column. And many forms never say that
 * the words before a field belong to it.
 */
function fit({ node, name, label, hint, column }: Thing, called: string, use: Use): number {
  const own = likeness(name, called);
  if (own > 0) return own + OWN - 1;
  const isField = fields.has(node.role);
  if (isField ? isForThat(node, called) : use === 'click' && isPartOf(node, called)) return 1;
  if (use !== 'set') return 0;
  if (isField) {
    if (likeness(column, called) > 0) return IN_COLUMN;
    if (likeness(label, called) === 2 || likeness(hint, called) === 2) return 2;
    if (isNameless(node) && plain(called) === node.role) return 1;
    if (isBeforeHint(name, called) || isBeforeHint(hint, called)) return 1;
  }
  return isOneOf(name, called) ? 1 : 0;
}

const hasCursor = ({ marks, children }: Node): boolean =>
  marks.includes('[active]') || children.some(hasCursor);
/** A menu that is open has the cursor in it. One that is always there, like at the top of a page, does not. */
const isInOpenMenu = ({ around }: Thing) =>
  around.some((one) => one.role === 'menu' && hasCursor(one));

/** The page says nothing about it, so all that anybody sees is "textbox". Then that is what it is called. */
const isNameless = ({ name, children }: Node) => !unquoted(name) && !children.some(isHint);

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

/** Some lists that a site made itself have no name, and only show what they are for, like "Labels". */
const isForThat = ({ role, name, children }: Node, called: string): boolean =>
  role === 'combobox' &&
  !unquoted(name) &&
  children.some(
    (child) =>
      !['option', 'listbox', 'text'].includes(child.role) && likeness(wordsIn(child), called) === 2,
  );

/** The one in a list that someone means: "33.8 oz" can be "33.8 oz  $49.00 (553 left)". */
export function pickFrom(options: string[], called: string): string | undefined {
  const ways = [
    (one: string) => one.trim() === called.trim(),
    (one: string) => likeness(one, called) === 2,
    (one: string) => likeness(one, called) === 1,
  ];
  for (const isIt of ways) {
    const found = [...new Set(options.filter(isIt))];
    if (found.length > 0) return found.length === 1 ? found[0] : undefined;
  }
  return undefined;
}

const urlOf = ({ children }: Node) => children.find(({ role }) => role === '/url')?.text;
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

/** Everything that has a ref, in the order of the page. Or all that has none, because no mouse gets to it. */
function thingsIn(roots: Node[], isAway = false): Thing[] {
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
    if ((ref === undefined) === isAway) {
      things.push({ node, around, ref: ref ?? '', name: own, label, hint, column });
    }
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
    // What a field shows is not the name of the next one.
    if (fields.has(node.role)) [before, label] = ['', ''];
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
  if (use === 'pick') return findChoice(choicesIn(things.filter(isHere)), called);
  const found = findThing(roots, things, called, use, isHere);
  return 'close' in found && found.elsewhere === undefined
    ? (outOfReach(roots, called, use, isHere) ?? found)
    : found;
}

/** Only its own name counts: whoever hears that it is there will wait for it. */
function outOfReach(
  roots: Node[],
  called: string,
  use: Use,
  isHere: (one: Thing) => boolean,
): Named | undefined {
  const target = called.split(/\s+>\s+/).at(-1) ?? '';
  const isMade = ({ node }: Thing) => (use === 'set' ? holders : actionable).has(node.role);
  const away = thingsIn(roots, true).filter(
    (one) => isMade(one) && isHere(one) && isShown(one) && fit(one, target, use) >= OWN,
  );
  if (away.length === 0) return undefined;
  return { off: true, ...(away.some(isOn) && { isAway: true }) };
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

/** Someone types in there, and nothing says what. */
const isBare = ({ node, name }: Thing) => fields.has(node.role) && !picks.has(node.role) && !name;
const isShown = ({ node, around }: Thing) =>
  ![node, ...around].some(({ marks }) => marks.includes('[aria-hidden]'));
const isOn = ({ node }: Thing) => !node.marks.includes('[disabled]');
/** It is not switched off, and people can see it. */
const isReady = (thing: Thing) => isOn(thing) && isShown(thing);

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
  // Of two that are in each other, like a button in the head of a list that opens, the inner one says it. But the box
  // to filter by in the head of a column is not what a press on that head means.
  const isField = ({ node }: Thing) => fields.has(node.role);
  const isIn = (one: Thing, other: Thing) => one.around.includes(other.node);
  found = found.filter(
    (one) =>
      !found.some((other) =>
        isField(one) ? isIn(one, other) : isIn(other, one) && !isField(other),
      ),
  );
  const places = words.slice(0, -1).toReversed();
  // Whoever has just opened a menu means what is in it.
  const inMenu = places.length === 0 ? found.filter(isInOpenMenu) : [];
  if (inMenu.length > 0) found = inMenu;
  for (const one of places) found = near(found, one, roots);
  const [alone, ...more] = found;
  if (alone && more.length === 0 && !places.every((one) => belongs(alone, one, roots))) {
    const where = whereabouts(alone);
    return { close: [], elsewhere: where ? `${where} > ${target}` : alone.ref };
  }
  const shown = found.filter(isShown);
  if (found.length > 0 && !shown.some(isOn)) return { off: true };
  // One that is switched off may still be the one that is meant.
  const ready = shown;
  const [first, ...others] = ready;
  if (!first) {
    const [only, ...more] = things.filter(
      ({ node, name }) => node.children.length === 0 && likeness(name, target) === 2,
    );
    const close = closeTo(target, useful);
    if (use === 'set') {
      const isIn = ({ around }: Thing) =>
        around.some(({ role, name }) => groups.has(role) && likeness(name, target) === 2);
      // The only field there that has no name is what the name of the group is for.
      const [field, ...more] = useful.filter((one) => isIn(one) && isBare(one));
      if (field && more.length === 0 && isReady(field)) return { ref: field.ref };
      const inside = things.filter((one) => picks.has(one.node.role) && isIn(one));
      if (inside.length > 0) return { close, choices: inside.map(({ name }) => name) };
      if (close.length > 0) return { close };
      const pressed = things.filter((one) => isHere(one) && isReady(one) && suits(one, 'click'));
      const buttons = closeTo(target, pressed);
      if (buttons.length > 0) return { close, buttons };
      const names = useful
        .filter(isReady)
        .map(
          ({ name, node }) => name || (isNameless(node) && fields.has(node.role) ? node.role : ''),
        );
      const all = [...new Set(names)].filter((one) => one !== '' && isShort(one));
      return { close, ...((all.length > 0 || names.length === 0) && { fields: all }) };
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
const isShort = (name: string) => name.length <= LONGEST_LABEL;

function closeTo(target: string, things: Thing[]): string[] {
  const wanted = plain(target).split(' ');
  const scored = things.flatMap(({ name }) => {
    const words = plain(name).split(' ');
    const isLike = (one: string, other: string) =>
      one === other || (other.length >= SHORTEST_START && one.startsWith(other));
    const isIn = (word: string) => words.some((one) => isLike(one, word) || isLike(word, one));
    const same = wanted.filter(isIn).length;
    return same > 0 && isShort(name) ? [{ name, same }] : [];
  });
  const names = scored.toSorted((a, b) => b.same - a.same).map(({ name }) => name);
  return [...new Set(names)].slice(0, MOST_CLOSE);
}
