import { hideTokens } from './hide.ts';

/** One line of a page outline, with everything inside it. */
export interface Node {
  role: string;
  name: string;
  /** Things like [e3] [checked]. */
  marks: string;
  text: string;
  children: Node[];
}

const LINE = /^(\/?[\w-]+)( "(?:[^"\\]|\\.)*"| \/.*?\/)?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/s;

/** Where a line ends in code or in a letter. An outline has one line for each thing, so it needs its own sign. */
export const BREAK = '\u2028';
const inWords = (text: string) => text.replaceAll(/\s*\u2028\s*/g, ' ');

/** Marks that only stand between other things, like "|", and icons that only a font can draw. */
const SEPARATOR = /^[\s"'|·•,.:;/()\u2013\u2014\p{Co}-]*$/u;

/** Boxes that only exist for layout. What is inside them is what matters. */
const boxes = new Set(['generic', 'rowgroup', 'cell', 'gridcell', 'none', 'presentation', 'text']);
const cells = new Set(['cell', 'gridcell', 'rowheader', 'columnheader']);
const groups = new Set(['row', 'list', 'listitem', 'table', 'group', 'paragraph', 'article']);

export const actionable = new Set(
  `button link textbox searchbox combobox checkbox radio switch slider spinbutton option menuitem
   menuitemcheckbox menuitemradio tab treeitem`.split(/\s+/),
);

/**
 * Shrinks Chromium's outline to what an agent needs: real pages are mostly empty boxes.
 * Refs stay, and so does anything with words or that can be clicked.
 * Links to the same site as `address` become paths, like /about. `first` is the ref of a box that
 * lies over everything else, so it comes before that. `show` says what to put in place of a token, when
 * this is not a page but data.
 */
export function tidy(
  outline: string,
  address?: string,
  { first, show }: { first?: string | undefined; show?: (value: string) => string } = {},
): string[] {
  const roots = readOutline(outline);
  const [only] = roots;
  const data = dataIn(roots);
  if (only && data !== undefined) {
    only.text = hideTokens(data, show);
    const lines = linesOf(only.text);
    if (lines) return lines;
  }
  const box = first && takeOut(roots, first);
  const all = (box ? [box, ...roots] : roots).flatMap((node) => shrink(node, address));
  // A file with only text in it.
  const [text] = all;
  if (all.length === 1 && text?.role === 'text' && text.text.includes(BREAK)) {
    return text.text.split(BREAK);
  }
  return all.flatMap((node) => print(node, 0));
}

function takeOut(nodes: Node[], ref: string): Node | undefined {
  for (const [at, node] of nodes.entries()) {
    const found = node.marks.includes(`[ref=${ref}]`) ? node : takeOut(node.children, ref);
    if (found === node) nodes.splice(at, 1);
    if (found) return found;
  }
  return undefined;
}

/** The refs of the boxes that a page has opened. Not of those in a page inside it. */
export const boxesIn = (outline: string): string[] =>
  [...outline.matchAll(BOX)].map(([, ref = '']) => ref);
const BOX = /^\s*- '?(?:alert)?dialog(?: "(?:[^"\\]|\\.)*")?(?: \[[^\]]*\])*? \[ref=(e\d+)\]/gm;

/** Some addresses give data and no page. */
export function dataIn([only, ...others]: Node[]): string | undefined {
  if (!only || others.length > 0 || only.children.length > 0) return undefined;
  const text = unquote(only.text).replaceAll(BREAK, '\n');
  return /^\s*[{[]/.test(text) ? text : undefined;
}

/** A line for each thing that data says. */
export function linesOf(data: string): string[] | undefined {
  try {
    return dataLines(JSON.parse(data), '', 0);
  } catch {
    return undefined;
  }
}

function dataLines(value: unknown, name: string, depth: number): string[] {
  const start = '  '.repeat(depth) + (name && `${name}: `);
  const short = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof value !== 'object' || value === null || short.length <= SHORT_DATA) {
    return [start + short.replaceAll('\n', ' ')];
  }
  const inside = Object.entries(value).flatMap(([key, one]) =>
    dataLines(one, Array.isArray(value) ? '-' : key, name ? depth + 1 : depth),
  );
  return name ? [start.trimEnd(), ...inside] : inside;
}
const SHORT_DATA = 100;

export function readOutline(outline: string): Node[] {
  const root: Node = { role: '', name: '', marks: '', text: '', children: [] };
  const open: { indent: number; node: Node }[] = [{ indent: -1, node: root }];
  for (const line of outline.split('\n')) {
    if (line.trim() === '') continue;
    const indent = line.length - line.trimStart().length;
    const node = readLine(line.trim().replace(/^- /, ''));
    while ((open.at(-1)?.indent ?? -1) >= indent) open.pop();
    open.at(-1)?.node.children.push(node);
    open.push({ indent, node });
  }
  return root.children;
}

function readLine(line: string): Node {
  // A line with a colon or a quote inside is wrapped in quotes itself.
  const [, wrapped, after = ''] = /^'((?:[^']|'')*)'(:.*)?$/.exec(line) ?? [];
  const plain = wrapped === undefined ? line : wrapped.replaceAll("''", "'") + after;
  const [, role = '', name = '', marks = '', text = ''] = LINE.exec(plain) ?? [];
  // An unknown kind of line is kept as it is, never dropped.
  if (!role) return { role: 'text', name: '', marks: '', text: seen(plain), children: [] };
  const isNamed = !/^ "\s*"$/.test(seen(name));
  return { role, name: isNamed ? seen(name) : '', marks, text: seen(readText(text)), children: [] };
}

/** Letters that nobody can see, or that only an icon font can draw, get in the way of finding a word. */
const seen = (text: string) => text.replaceAll(/[\u200b\u2060\ufeff\u00ad\p{Co}]/gu, '');

/** Takes the quotes off, unless there are line breaks to keep. */
function readText(text: string): string {
  if (!/^".*"$/.test(text)) return text;
  try {
    const json = text.replace(/\\(?:x([0-9a-f]{2})|.)/g, (all, hex) => (hex ? `\\u00${hex}` : all));
    const plain = JSON.parse(json) as string;
    return plain.includes('\n') ? text : plain;
  } catch {
    return text;
  }
}

const BETWEEN = ' | ';
/** One thing on one line, so that searching for a word in it brings all of it. */
const ITEM =
  /^\s*(?:row|columns|listitem|article|group|figure|term|definition)(?: "(?:[^"\\]|\\.)*")?(?: \[(\w+)\])?: /;
const ROW = /^\s*(?:row|columns)(?: \[(\w+)\])?: /;
/** One thing in a line that holds several, with everything that belongs to it. */
const PART = /[\w-]+(?: "(?:[^"\\]|\\.)*")?(?: \[[^\]]*\])+(?: -> \S+)?(?:: [^|]*)?/g;

/** The words about the thing with this ref. */
export function lineOf(lines: string[], ref: string): string | undefined {
  const mark = `[${ref}]`;
  const line = lines.find((one) => one.includes(mark));
  if (line === undefined || ITEM.exec(line)?.[1] === ref) return line?.trim();
  const parts = line.match(PART) ?? [];
  return (parts.find((part) => part.includes(mark)) ?? line).trim();
}

const isClickable = ({ role, marks }: Node) =>
  actionable.has(role) || marks.includes('[cursor=pointer]');
const hasUse = (node: Node): boolean => isClickable(node) || node.children.some(hasUse);

/** "\\"on\\"" as a page writes it, and not as the outline does. */
export const nameOf = ({ name }: Node) => unquote(name.trim()).replaceAll('\\"', '"');
const quoted = (words: string) => ` "${words.replaceAll('"', '\\"')}"`;

/** Everything a thing says, in the order of the page. */
export function wordsIn(node: Node): string {
  const known = said.get(node);
  if (known !== undefined) return known;
  const inside = node.children.filter(({ role }) => !role.startsWith('/')).map(wordsIn);
  let words = '';
  for (const part of [nameOf(node) || inWords(node.text), ...inside]) {
    const isSign = SEPARATOR.test(part) && !/^[,.:;]$/.test(part);
    if (part && !isSign) words += (words && !isTight(words, part) ? ' ' : '') + part;
  }
  said.set(node, words);
  return words;
}
const isTight = (before: string, after: string) =>
  /^[,.;:!?)\]%’]/.test(after) || /[([$€£#]$/.test(before);
/** Big pages are asked the same thing many times. */
const said = new WeakMap<Node, string>();

/** A link, button or card that says this much is no name any more, but a text. */
const LONGEST_NAME = 300;
/** The sign after a heading, that leads to the heading, and the number of a note, like "[2]". */
const SIGN = /^([#¶§🔗\s]*|\[\w{1,3}\])$/u;

function shrink(node: Node, address: string | undefined): Node[] {
  // The real box behind one that the site drew itself. Nobody sees it, and the other one has the name.
  if (node.marks.includes('[aria-hidden]') && !node.name) return [];
  const row = rowOf(node, address);
  if (row) return /[^-| ]/.test(row.text) ? [row] : [];
  const url = node.children.find((child) => child.role === '/url')?.text;
  const to = url && shorten(url, address);
  const isUsed = isClickable(node);
  const isBox = boxes.has(node.role);
  const isGroup = groups.has(node.role);
  const all = joined(node.children)
    .filter((child) => child.role !== '/url')
    // A frame is another page, with an address we don't know here.
    .flatMap((child) => shrink(child, node.role === 'iframe' ? undefined : address));
  const hasLines = all.some(({ text }) => text.includes(BREAK));
  // A link called "Home" doesn't need the word "Home" inside it as well.
  const isTwice = (child: Node) => node.name !== '' && !hasLines && isSaid(child, nameOf(node));
  const inside = all.filter((child) => !isTwice(child));
  const isWhole = isUsed && !fields.has(node.role) && !inside.some(hasUse);
  const words = isWhole ? wordsIn({ ...node, name: '', children: inside }) : '';
  const isShort = isWhole && words.length <= LONGEST_NAME;
  // What is in a link is what it is called. Pages often don't give it another name.
  const isNamed = isShort && !node.name && words !== '';
  const children = isShort ? [] : withDefinitions(withoutEchoes(withoutTwins(inside)));
  // A box that can be pressed as a whole, with things to press in it, is only a box.
  if (isBox && isUsed && !node.name && !node.text && inside.some(hasUse)) return children;
  if (url && /^"?#/.test(url) && SIGN.test(nameOf(node) + words)) return [];
  const small: Node = {
    ...node,
    // Chromium names a table row after everything in it. Saying it all twice helps nobody.
    name: isNamed
      ? quoted(words)
      : (isBox || isGroup || cells.has(node.role)) && isRepeated(node.name, children)
        ? ''
        : isGroup
          ? withoutTitle(node.name, children)
          : node.name,
    text:
      isNamed || (isBox && SEPARATOR.test(node.text)) ? '' : isShort ? wordsOnly(words) : node.text,
    marks: marksOf(node, to),
    children,
  };
  if (isUsed) return [withHint(withOptions(small))];
  if (small.role === 'iframe') return [small];
  if (!small.name && !small.text && children.length === 0) {
    // That there is nothing is worth knowing, when the page says for what.
    return node.role === 'definition' ? [{ ...small, text: '-' }] : [];
  }
  if (!small.name && !small.text && (isBox || (isGroup && children.length === 1))) return children;
  return [inOneLine(plainText(small))];
}

/** Without the arrows and stars that only decorate. */
const wordsOnly = (text: string) => (/[\p{L}\p{N}]/u.test(text) ? text : '');

/** A ref is for what can be used. */
function marksOf(node: Node, to: string | undefined): string {
  const marks = node.marks.replace(' [cursor=pointer]', '').replace('[ref=', '[');
  if (to) return `${marks} -> ${to}`;
  return isClickable(node) ? marks : withoutRefs(marks);
}

/** Is everything it says in there already, and nothing to use? */
const isSaid = (node: Node, name: string): boolean =>
  !isClickable(node) &&
  node.role !== 'iframe' &&
  name.includes(nameOf(node)) &&
  name.includes(node.text) &&
  node.children.every((child) => isSaid(child, name));

/** The picture and the title of a thing often lead to the same page. The title is enough. */
function withoutTwins(children: Node[]): Node[] {
  const addressOf = ({ role, marks }: Node) =>
    role === 'link' ? / -> (\S+)$/.exec(marks)?.[1] : undefined;
  return children.filter((one, at) => {
    const to = addressOf(one);
    if (to === undefined || one.children.length > 0) return true;
    const words = nameOf(one);
    return !children.some((other, place) => {
      if (place === at || Math.abs(place - at) > 4 || addressOf(other) !== to) return false;
      const others = nameOf(other);
      if (SEPARATOR.test(words)) return !SEPARATOR.test(others) || place < at;
      return others !== words ? others.includes(words) : words !== '' && place < at;
    });
  });
}

/** The words before a field, or next to a box to tick, are what it is called. Once is enough. */
function withoutEchoes(children: Node[]): Node[] {
  const isEcho = ({ text }: Node, one: Node | undefined, roles: Set<string>) =>
    one !== undefined && roles.has(one.role) && nameOf(one) === text;
  return children.filter((one, at) => {
    const [before, after] = [children[at - 1], children[at + 1]];
    const isSaidTwice =
      isEcho(one, before, ticked) || isEcho(one, after, ticked) || isEcho(one, after, fields);
    return one.role !== 'text' || !isSaidTwice;
  });
}
const ticked = new Set('checkbox radio switch'.split(' '));

/** "Invoice: 88210" on one line: the name of something, and what it is. */
function withDefinitions(children: Node[]): Node[] {
  const all: Node[] = [];
  const pairs = new Set<Node>();
  for (const child of children) {
    const before = all.at(-1);
    const isPlain = child.children.length === 0 && before?.children.length === 0 && !before.marks;
    const isNext = child.role === 'definition' && isPlain;
    if (!before || !isNext || !(before.role === 'term' || pairs.has(before))) {
      all.push(child);
      continue;
    }
    const between = pairs.has(before) ? BETWEEN : /[:?!.]$/.test(before.text) ? ' ' : ': ';
    const pair = { ...before, role: 'text', text: before.text + between + child.text };
    pairs.add(pair);
    all[all.length - 1] = pair;
  }
  return all;
}

const fields = new Set('textbox searchbox combobox spinbutton slider listbox'.split(' '));
/** Words that only look different: bold, slanted, or like code. */
const styled = new Set(
  'text strong emphasis code superscript subscript mark time insertion deletion'.split(' '),
);
const plainRoles = new Set([...boxes, ...styled, 'paragraph', 'caption', 'img']);

/** Words are just words. It doesn't matter what kind of box they are in. */
function plainText(node: Node): Node {
  const { role, marks, text, children } = node;
  if (!plainRoles.has(role) || children.length > 0 || withoutRefs(marks) !== marks) return node;
  const name = nameOf(node);
  const words = name && text && !text.includes(name) ? `${name}: ${text}` : text || name;
  return role === 'img'
    ? { ...node, marks: '' }
    : { role: 'text', name: '', marks: '', text: words, children: [] };
}

/** What can stand on one line, and how much of it. Lists of links are menus. */
const LONGEST_LINE = 500;
const LONGEST_TEXT = 3000;
const LONGEST_LIST = 400;
const flowing = new Set(['paragraph', 'heading', 'term', 'definition', 'caption', 'blockquote']);
const lined = new Set([
  ...flowing,
  ...styled,
  ...`row generic cell gridcell rowheader columnheader listitem article group figure list navigation search tablist
   toolbar menubar menu radiogroup status note`.split(/\s+/),
]);

/** A whole thing on one line: a search result, a question with its answers, a menu. */
function inOneLine(node: Node): Node {
  if (!lined.has(node.role) || node.children.length === 0 || node.text.includes(BREAK)) return node;
  const most = flowing.has(node.role)
    ? LONGEST_TEXT
    : node.role === 'list'
      ? LONGEST_LIST
      : LONGEST_LINE;
  const text = lineIn(node, BETWEEN);
  if (text === undefined || withoutAddress(text).length > most) return node;
  if (node.role === 'paragraph') return { role: 'text', name: '', marks: '', text, children: [] };
  return { ...node, text, children: [] };
}

function lineIn(node: Node, between: string): string | undefined {
  const parts = [node.text];
  for (const child of node.children) {
    // The lines of code stay lines.
    if (child.text.includes(BREAK) && !fields.has(child.role)) return undefined;
    const isLeaf = child.children.length === 0;
    if (!isLeaf && !lined.has(child.role)) return undefined;
    // What is on one line already says what it is. In another line, that is one word too many.
    const isBare =
      lined.has(child.role) && child.role !== 'status' && !/\[\w*\d\]/.test(child.marks);
    const words = child.role === 'img' && flowing.has(node.role) ? nameOf(child) : lineFor(child);
    const part = !isLeaf ? lineIn(child, ' ') : isBare ? child.text : words;
    if (part === undefined || (child.role === 'list' && !isLeaf)) return undefined;
    // Otherwise nobody can see where one thing ends and the next begins.
    if (node.role === 'list' && part.includes(BETWEEN)) return undefined;
    parts.push(isBare && child.name ? `${nameOf(child)}: ${part}` : part);
  }
  return parts.filter(Boolean).join(flowing.has(node.role) ? ' ' : between);
}

/** "combobox "Size" [e3]: Small (or: Medium, Large)". */
function withOptions(node: Node): Node {
  const { role, children } = node;
  const isPlainOption = (one: Node) =>
    one.role === 'option' && one.children.length === 0 && !/\[\w*\d\]/.test(one.marks);
  if (role !== 'combobox' || children.length === 0 || !children.every(isPlainOption)) return node;
  const isPicked = ({ marks }: Node) => marks.includes('[selected]');
  const others = children.filter((one) => !isPicked(one)).map(nameOf);
  const picked = children.filter(isPicked).map(nameOf).join(', ');
  const text = `${picked || '-'}${others.length > 0 ? ` (or: ${others.join(', ')})` : ''}`;
  return text.length > LONGEST_LIST ? node : { ...node, text, children: [] };
}

/** "textbox "Mail" [e3] (you@example.com): ada@tea.test". */
function withHint(node: Node): Node {
  if (!fields.has(node.role) || node.children.length === 0) return node;
  const { marks, text } = node;
  const hint = node.children.find(isHint)?.text ?? '';
  const rest = node.children.filter((one) => !isHint(one));
  const isValue = rest.length === 1 && rest[0]?.role === 'text';
  return {
    ...node,
    marks: hint && hint !== nameOf(node) ? `${marks} (${hint})` : marks,
    text: text || (isValue ? (rest[0]?.text ?? '') : ''),
    children: isValue ? [] : rest,
  };
}
/** What a field shows while it is empty. */
export const isHint = ({ role }: Node) => role === '/placeholder';

/** A table row as one line: "row: Tea | $7 | link "Buy" [e8]". Undefined when it holds more. */
function rowOf({ role, marks, children }: Node, address: string | undefined): Node | undefined {
  if (role !== 'row' || children.length < 2) return undefined;
  if (!children.every((cell) => cells.has(cell.role))) return undefined;
  const parts = children.map((cell) => {
    if (cell.text.includes(BREAK)) return undefined;
    const isText = cell.children.length === 0 && !isClickable(cell);
    const text = isText
      ? nameOf(cell) || cell.text
      : lineIn({ ...cell, name: '', text: '', children: shrink(cell, address) }, ' ');
    const order = / \[(a|de)scending\]/.exec(cell.marks)?.[0] ?? '';
    return text && order && !text.includes(order) ? text + order : text;
  });
  if (parts.some((part) => part === undefined)) return undefined;
  const text = parts.map((one) => one || '-').join(BETWEEN);
  if (withoutAddress(text).length > LONGEST_LINE) return undefined;
  const isHead = children.every((cell) => cell.role === 'columnheader');
  return {
    ...{ role: isHead ? 'columns' : 'row', name: '', children: [], text },
    marks: isClickable({ role, name: '', marks, text: '', children: [] })
      ? marks.replace(' [cursor=pointer]', '').replace('[ref=', '[')
      : '',
  };
}

/** What pages put between two things. */
const BAR = /^[\s|·•]*$/;
/** And around one: "[ link ] [ link ]". */
const BRACKETS = /^[\s[\](){}]*$/;
const isWords = ({ role, name, marks, text, children }: Node) =>
  styled.has(role) && !name && text !== '' && !marks.includes('cursor=pointer') && !children.length;

/** "**2** items left" is one sentence. Chromium gives it in two parts, and then nobody finds it. */
function joined(children: Node[]): Node[] {
  const all: Node[] = [];
  for (const [at, child] of children.entries()) {
    const isAlone = ![children[at - 1], children[at + 1]].some((one) => one && isWords(one));
    if (isWords(child) && (BAR.test(child.text) || (isAlone && BRACKETS.test(child.text))))
      continue;
    const before = all.at(-1);
    if (!before || !isWords(before) || !isWords(child)) {
      all.push(child);
      continue;
    }
    const isClose = child.role.endsWith('script') || isTight(before.text, child.text);
    const text = before.text + (isClose ? '' : ' ') + child.text;
    all[all.length - 1] = { role: 'text', name: '', marks: '', text, children: [] };
  }
  return all;
}

const LONG_TITLE = 20;
/** "Door squeaks. More below." is "…. More below.", when the title is a link right inside it. */
function withoutTitle(name: string, children: Node[]): string {
  const title = children.find(
    (one) =>
      one.role === 'link' &&
      nameOf(one).length >= LONG_TITLE &&
      name.includes(unquote(one.name.trim())),
  );
  return title ? name.replace(unquote(title.name.trim()), () => '…') : name;
}

function isRepeated(name: string, children: Node[]): boolean {
  const inside = children.flatMap((child) => print(child, 0)).join('\n');
  return (
    name !== '' &&
    unquote(name.trim())
      .split(/\s+/)
      .every((word) => inside.includes(word))
  );
}

function lineFor({ role, name, marks, text: all }: Node): string {
  if (role === 'text') return all;
  const text = all && lettersOf(all) === lettersOf(name) ? '' : all;
  if (role !== 'heading') return `${role}${name}${marks}${text ? `: ${text}` : ''}`;
  const level = Number(/\[level=(\d)\]/.exec(marks)?.[1] ?? 2);
  const rest = marks.replace(/ \[level=\d\]/, '');
  const words = unquote(name.trim()).replaceAll('\\"', '"');
  return `${'#'.repeat(level)} ${[words, text].filter(Boolean).join(' ')}${rest}`;
}

function print(node: Node, depth: number): string[] {
  const { role, name, marks, text } = node;
  const space = '  '.repeat(depth);
  if (!text.includes(BREAK) || fields.has(role)) {
    const inside = node.children.flatMap((child) => print(child, depth + 1));
    // What someone wrote in a field, and where its lines end.
    return [space + lineFor(node).replaceAll(BREAK, ' ⏎ '), ...inside];
  }
  const isBare = plainRoles.has(role) && !name && withoutRefs(marks) === '';
  const start = isBare ? space : `${space}  `;
  return [
    ...(isBare ? [] : [space + lineFor({ ...node, text: '' })]),
    ...['```', ...text.split(BREAK), '```'].map((line) => (start + line).trimEnd()),
    ...node.children.flatMap((child) => print(child, isBare ? depth : depth + 1)),
  ];
}

function shorten(link: string, address: string | undefined): string {
  if (/^javascript:/i.test(link)) return '';
  const url = address ? URL.parse(link, address) : null;
  if (!url || !address) return link;
  // A place on this same page. Its address is often long, and says nothing new.
  // And "#" by itself is only there to be pressed.
  if (url.href.startsWith(`${address.split('#')[0]}#`)) return url.hash;
  const isHere = url.origin === new URL(address).origin;
  const short = isHere ? url.pathname + url.search + url.hash : url.href;
  // What was hidden before this keeps its spaces.
  return short.replaceAll(/\[(?:hidden|secret):[^\][]*\]/g, (one) => one.replaceAll('%20', ' '));
}

export const unquote = (text: string) => text.replace(/^"(.*)"$/s, '$1');

const MOST_AROUND = 8;
/** Something on a page that its outline says too little about. */
export interface Extra {
  name: string;
  /** Like "descending", for the column that a table is sorted by. */
  mark?: string | undefined;
  /** What it holds now. */
  text?: string | undefined;
}

/**
 * Puts in what an outline leaves out: 'columnheader "Age" [descending] [ref=e7]'. A name in there
 * can be longer than the one that is known, unless that is the whole name.
 */
export function withExtras(
  outline: string,
  role: string,
  things: Extra[],
  { isWhole = false } = {},
): string {
  if (!things.some(({ mark }) => mark)) return outline;
  const start = new RegExp(`^\\s*- '?${role} "((?:[^"\\\\]|\\\\.)*)"`);
  const lines = outline.split('\n');
  const names = lines.map((line) => lettersOf(start.exec(line)?.[1] ?? ''));
  for (const [at, { name, mark, text }] of things.entries()) {
    if (!mark) continue;
    const known = lettersOf(name);
    const isIt = (one: string) => one !== '' && (isWhole ? one === known : one.startsWith(known));
    // Several tables can have a column "Age". The third here is the third there, if there are as many.
    const [here, there] = [names, things.map((thing) => lettersOf(thing.name))].map((all) =>
      all.flatMap((one, index) => (isIt(one) ? [index] : [])),
    );
    const line = here?.[there?.indexOf(at) ?? -1];
    if (line === undefined || here?.length !== there?.length) continue;
    const marked = (lines[line] ?? '').replace(start, (found) => `${found} [${mark}]`);
    lines[line] = marked + (text ? `: ${text}` : '');
  }
  return lines.join('\n');
}
const lettersOf = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

const depthOf = (line: string) => line.length - line.trimStart().length;

const FRAMES = /\[ref=(f\d+)e\d+\]/g;
/** What stands after the name of a thing. Nothing of this is what the page says. */
const MARKS = /^\s*- '?[\w-]+(?: "(?:[^"\\]|\\.)*")?((?: \[[^\]]*\])+)/;

/**
 * A page without some of the pages inside of it. `isOther` gets how the refs in one begin, like "f2". Where there is
 * none, nobody can tell what page that is, so that one goes too. A page can write a ref as a text, so one of another
 * page is enough, wherever it is.
 */
export function withoutFrames(outline: string, isOther: (frame: string) => boolean): string {
  const lines = outline.split('\n');
  const framesIn = (text = '') => [...text.matchAll(FRAMES)].map(([, frame = '']) => frame);
  const isFromOther = (line: string) => framesIn(line).some(isOther);
  const insideOf = (at: number) => {
    const depth = depthOf(lines[at] ?? '');
    const end = lines.findIndex((line, next) => next > at && depthOf(line) <= depth);
    return lines.slice(at + 1, end < 0 ? undefined : end);
  };
  let left = Number.POSITIVE_INFINITY;
  return lines
    .filter((line, at) => {
      if (depthOf(line) > left) return false;
      left = Number.POSITIVE_INFINITY;
      if (isFromOther(line)) return false;
      if (!/^\s*- '?iframe\b/.test(line)) return true;
      const first = insideOf(at).find((one) => framesIn(MARKS.exec(one)?.[1]).length > 0);
      if (first === undefined || isFromOther(first)) left = depthOf(line);
      return true;
    })
    .join('\n');
}

/** A text on a page where the line breaks and the spaces mean something, like code. */
export interface Lines {
  text: string;
  /** What someone wrote in a field. */
  isField: boolean;
  /** Which thing it belongs to. Without this, it has to say the same there, to the last sign. */
  ref?: string;
}

interface Place {
  node: Node;
  /** Its own line, and the first one after all that is in it. */
  at: number;
  end: number;
  depth: number;
  inside: Place[];
  /** All that it says, without spaces. */
  letters: string;
}
const withoutSpaces = (text: string) => seen(text).replaceAll(/\s+/g, '');

/**
 * Puts the line breaks and the spaces back that an outline leaves out. In Python, a text without them says
 * something else. Only where every sign is the same, so nothing can end up in the wrong place.
 */
export function withLines(outline: string, texts: Lines[]): string {
  if (texts.length === 0) return outline;
  const lines = outline.split('\n');
  const all = placesIn(lines);
  const gone = new Set<number>();
  let from = 0;
  for (const { text, isField, ref } of texts) {
    const letters = withoutSpaces(text);
    const fits = ({ role }: Node) => (isField ? role === 'textbox' : !actionable.has(role));
    const isIt = (one: Place) =>
      ref ? one.node.marks.includes(`[ref=${ref}]`) : one.letters === letters && fits(one.node);
    let place = letters ? all.find((one, nth) => (ref || nth >= from) && isIt(one)) : undefined;
    if (!place) continue;
    // The smallest box that has all of it.
    for (let next: Place | undefined = place; next; next = next.inside.find(isIt)) place = next;
    if (!ref) from = all.indexOf(place) + 1;
    const { role, name, marks } = place.node;
    const own = isField ? name : '';
    const start = `${' '.repeat(place.depth)}- ${role}${own}${marks}: `;
    lines[place.at] = start + linesFrom(isField ? withEdges(text) : text).join(BREAK);
    // What can be pressed in there stays.
    const kept = place.inside.flatMap((one) => usedIn(one));
    for (let at = place.at + 1; at < place.end; at++) {
      if (!kept.some((one) => at >= one.at && at < one.end)) gone.add(at);
    }
  }
  return lines.filter((_, at) => !gone.has(at)).join('\n');
}

/** Nobody sees a space at the end, but a site that wants the same text back does. */
const withEdges = (text: string) => text.replace(/^ +| +$/g, (spaces) => '␣'.repeat(spaces.length));

const linesFrom = (text: string) =>
  seen(text)
    .replace(/^(?:[^\S\n]*\n)+/, '')
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.trimEnd());

const usedIn = (place: Place): Place[] =>
  actionable.has(place.node.role) ? [place] : place.inside.flatMap(usedIn);

function placesIn(lines: string[]): Place[] {
  const all: Place[] = [];
  const open: Place[] = [];
  for (const [at, line] of lines.entries()) {
    if (line.trim() === '') continue;
    const depth = depthOf(line);
    for (let last = open.at(-1); last && last.depth >= depth; last = open.at(-1)) {
      last.end = at;
      open.pop();
    }
    const node = readLine(line.trim().replace(/^- /, ''));
    const place = { node, at, end: lines.length, depth, inside: [], letters: '' };
    open.at(-1)?.inside.push(place);
    open.push(place);
    all.push(place);
  }
  // From the end, so what is inside comes first.
  for (const place of all.toReversed()) {
    const { node, inside } = place;
    if (node.role.startsWith('/')) continue;
    const letters = withoutSpaces(node.text) + inside.map((one) => one.letters).join('');
    place.letters = letters || withoutSpaces(nameOf(node));
  }
  return all;
}

/** Things that belong together: one row, one search result, one question of a form. */
const TOGETHER = /^\s*(row|listitem|article|group|paragraph|figure)\b/;

/** A search result with its tags. */
const MOST_IN_ITEM = 20;
/** What something is called is at its start. */
const START_OF_ITEM = 4;
const LONGEST_ITEM = 60;

/** The lines of the row, card or item that a line is in, and what to keep of a big one. */
function itemOf(lines: string[], index: number, big: 'start' | 'ends' | 'nothing'): number[] {
  let depth = depthOf(lines[index] ?? '');
  for (let at = index - 1; at >= 0 && index - at <= LONGEST_ITEM && depth > 0; at--) {
    const line = lines[at] ?? '';
    if (depthOf(line) >= depth) continue;
    depth = depthOf(line);
    if (!TOGETHER.test(line)) continue;
    const item = [at];
    for (let next = at + 1; next < lines.length; next++) {
      if (depthOf(lines[next] ?? '') <= depth) break;
      item.push(next);
    }
    if (item.length <= MOST_IN_ITEM) return item;
    const start = big === 'nothing' ? [] : item.slice(0, START_OF_ITEM);
    return big === 'ends' ? [...start, ...item.slice(-START_OF_ITEM)] : start;
  }
  return [];
}

/** A shop has a hundred boxes to filter by, and they come before what it sells. */
const MOST_BOXES = 5;
const FIRST_BOXES = 3;

/** Boxes to tick that follow each other, each with the link that is called the same. */
function boxesFrom(lines: string[], from: number): { line: string; end: number }[] {
  const nameIn = (line: string | undefined) =>
    /^\s*[\w-]+ ("(?:[^"\\]|\\.)*")/.exec(line ?? '')?.[1];
  const boxes: { line: string; end: number }[] = [];
  for (let at = from; at < lines.length; at++) {
    const line = lines[at] ?? '';
    if (!/^\s*(listitem: )?checkbox\b/.test(line) || depthOf(line) !== depthOf(lines[from] ?? ''))
      break;
    const isTwin = /^\s*link /.test(lines[at + 1] ?? '') && nameIn(lines[at + 1]) === nameIn(line);
    if (isTwin) at++;
    boxes.push({ line, end: at });
  }
  return boxes;
}

const MOST_OPTIONS = 12;
const FIRST_OPTIONS = 5;

/** A list of all countries says little. Its first ones, and what is picked, say enough. */
export function folded(lines: string[]): string[] {
  const isOption = (line: string | undefined) => /^[\s+]*option\b/.test(line ?? '');
  const all: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    const boxes = boxesFrom(lines, at);
    if (boxes.length > MOST_BOXES) {
      const kept = boxes.filter(({ line }, nth) => nth < FIRST_BOXES || line.includes('[checked]'));
      const [space = ''] = /^[\s+]*/.exec(lines[at] ?? '') ?? [];
      const left = boxes.length - kept.length;
      all.push(
        ...kept.map(({ line }) => line),
        `${' '.repeat(space.length)}(${left} more to tick: --find shows them)`,
      );
      at = boxes.at(-1)?.end ?? at;
      continue;
    }
    if (!isOption(lines[at])) {
      all.push(lines[at] ?? '');
      continue;
    }
    let end = at;
    while (isOption(lines[end])) end++;
    const options = lines.slice(at, end);
    const kept = options.filter((one, nth) => nth < FIRST_OPTIONS || one.includes('[selected]'));
    if (options.length <= MOST_OPTIONS) all.push(...options);
    else {
      const left = options.length - kept.length;
      const [space = ''] = /^[\s+]*/.exec(options[0] ?? '') ?? [];
      all.push(...kept, `${' '.repeat(space.length)}(${left} more options: --find shows them)`);
    }
    at = end - 1;
  }
  return all;
}

const SHORT_WORD = 3;

/** Keeps the lines that match, what they are inside of, and the lines right around them. */
export function narrow(
  lines: string[],
  options: { find?: string | string[] | undefined; actions?: boolean },
) {
  const find = [options.find ?? []].flat().map((one) => one.toLowerCase());
  if (find.length === 0 && !options.actions) return lines;
  const wanted = find.map((one) => {
    // "Age" is in every "Page" and "Language" as well.
    const starts = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(one)}`, 'iu');
    if (one.length <= SHORT_WORD && lines.some((line) => starts.test(line))) return starts;
    return new RegExp(escaped(one), 'i');
  });
  const isFound = (line: string) => wanted.some((one) => one.test(line));
  const kept = new Set<number>();
  const inside: number[] = [];
  /** The line with the names of the columns, and if someone looks for one of those. */
  let head: { index: number; isFound: boolean } | undefined;
  for (const [index, line] of lines.entries()) {
    while (inside.length > 0 && depthOf(lines[inside.at(-1) ?? 0] ?? '') >= depthOf(line)) {
      inside.pop();
    }
    const role = /^\s*([\w-]+)/.exec(line)?.[1] ?? '';
    // Only what can be used has a ref.
    const isUsed = actionable.has(role) || withoutRefs(line) !== line;
    const matches = (!options.actions || isUsed) && (find.length === 0 || isFound(line));
    if (/^\s*columns\b/.test(line)) head = { index, isFound: matches };
    else if (!ROW.test(line) || depthOf(line) !== depthOf(lines[head?.index ?? 0] ?? '')) {
      head = undefined;
    }
    // A row says little without the names of its columns, and a name little without its rows.
    if (head && find.length > 0 && matches) kept.add(head.index);
    if (head?.isFound && find.length > 0) kept.add(index);
    // The words "Your name" and the field they belong to are often separate lines. So are the
    // word "Color" and the buttons under it.
    const next = [index + 1];
    for (let at = index + 2; at < lines.length && next.length < MOST_AROUND; at++) {
      if (depthOf(lines[at] ?? '') <= depthOf(lines[index + 1] ?? '')) break;
      next.push(at);
    }
    const isAlone = !matches || options.actions || ITEM.test(line);
    const item = isAlone ? [] : itemOf(lines, index, 'start');
    const around = isAlone || item.includes(index) ? item : [...item, index - 1, ...next];
    // With only --actions, the boxes around a button add little.
    if (matches)
      for (const at of find.length > 0 ? [...inside, ...around, index] : [index]) kept.add(at);
    inside.push(index);
  }
  return lines.filter((_, index) => kept.has(index));
}

const MOST_LINES = 3;
const REFS = / \[(?:f\d+)?e\d+\]/g;
export const withoutRefs = (line: string) => line.replace(REFS, '');
export const refsIn = (lines: string[]): string[] =>
  (lines.join('\n').match(REFS) ?? []).map((one) => one.slice(2, -1));

/**
 * The heading of a page, and the few lines that best fit each word. What a page says about
 * something is short, so short lines come before text that happens to use the word.
 */
export function linesWith(lines: string[], words: string[]): string[] {
  const kept = new Set<number>();
  const keep = (index: number, isLabel: boolean) => {
    const depth = depthOf(lines[index] ?? '');
    kept.add(index);
    // "Uploaded by Ada at 9:00" is a row, with four things in it.
    // Of "Versions" and all of them, the newest is at one of the ends.
    if (isLabel) for (const at of itemOf(lines, index, 'ends')) kept.add(at);
    // "Likes" and "8.4k" are often two lines, in any order.
    if (isLabel && index > 0) kept.add(index - 1);
    let more = isLabel ? 2 : 1;
    for (let at = index + 1; at < lines.length && at <= index + MOST_AROUND; at++) {
      const isInside = depthOf(lines[at] ?? '') > depth;
      if (!isInside && --more <= 0) break;
      kept.add(at);
    }
  };
  const said = lines.map((line) =>
    line
      .replace(REFS, '')
      .replace(/ -> \S+/, '')
      .replaceAll('_', ' ')
      .trim(),
  );
  for (const [index, line] of lines.entries()) if (/^\s*# /.test(line)) keep(index, false);
  for (const word of words) {
    const isThere = (one: string) => said.some((line) => isIn(line, one));
    const asked = spaced(word);
    const wanted = !isThere(asked) && mentions(said.join('\n'), asked) ? asked.slice(0, -1) : asked;
    const all = said.map((_, index) => index);
    const exact = all.filter((index) => wholeWord(wanted).test(said[index] ?? ''));
    const found = exact.length > 0 ? exact : all.filter((index) => isIn(said[index], wanted));
    const best = found.toSorted((a, b) => (said[a]?.length ?? 0) - (said[b]?.length ?? 0));
    for (const index of best.slice(0, MOST_LINES)) {
      const plain = (said[index] ?? '').replace(/^[\w-]+(?= "|: )/, '').toLowerCase();
      const alone = plain.replaceAll(/\[[^[\]]*\]|\([^()]*\)/g, '');
      const rest = alone.replace(wanted, '').replaceAll(/[^\p{L}\p{N}]/gu, '');
      // Only the word itself, or "versions" for "version".
      keep(index, rest.length <= 2 && !/\d/.test(rest));
    }
  }
  const heads = [...kept].filter((index) => ROW.test(lines[index] ?? ''));
  for (const index of heads) {
    const depth = depthOf(lines[index] ?? '');
    for (let at = index - 1; at >= 0; at--) {
      const line = lines[at] ?? '';
      if (!ROW.test(line) || depthOf(line) !== depth) break;
      if (/^\s*columns\b/.test(line)) kept.add(at);
    }
  }
  return lines.filter((_, index) => kept.has(index));
}

const isIn = (line: string | undefined, word: string) => line?.toLowerCase().includes(word);
const spaced = (text: string) => text.toLowerCase().replaceAll('_', ' ');

/** Is this word there? "Star" is what someone means with "stars". */
export function mentions(text: string, word: string): boolean {
  const [all, wanted] = [spaced(text), spaced(word)];
  return (
    all.includes(wanted) || (/[^s]s$/.test(wanted) && wholeWord(wanted.slice(0, -1)).test(all))
  );
}
const wholeWord = (word: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}(?![\\p{L}\\p{N}])`, 'iu');
const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Without where the keyboard is, because moving that changes nothing. */
const plain = (line: string) => line.trim().replace(' [active]', '');

const withoutAddress = (line: string) => line.replaceAll(/ -> \S+/g, '');

export interface Difference {
  /** What is new, and what is gone. */
  added: string[];
  gone: string[];
  /** The part of the page that changed, as it is now. New lines start with "+". */
  now: string[];
}

export function compare(before: string[], after: string[]): Difference {
  const minus = (from: string[], take: string[]) => {
    const left = new Map<string, number>();
    for (const line of take) left.set(plain(line), (left.get(plain(line)) ?? 0) + 1);
    return from.map(plain).filter((line) => {
      const count = left.get(line) ?? 0;
      left.set(line, count - 1);
      return count <= 0;
    });
  };
  const [added, gone] = [minus(after, before), minus(before, after)];
  // A filter that is kept in the address changes every link on the page. That says nothing new.
  const [oldLinks, newLinks] = [gone, added].map((lines) => new Set(lines.map(withoutAddress)));
  const isNews = (line: string, others: Set<string> | undefined) =>
    !(line.includes(' -> ') && others?.has(withoutAddress(line)));
  const news = {
    added: added.filter((line) => isNews(line, oldLinks)),
    gone: gone.filter((line) => isNews(line, newLinks)),
  };
  const only = news.added.length + news.gone.length > 0 ? news : { added, gone };
  return { ...only, now: partOf(before, after, only.added) };
}

/** Unchanged lines between two changed ones. With more than this, they are two places. */
const MOST_BETWEEN = 3;

/** A new price says little without the name next to it, and a sorted table has nothing new at all. */
function partOf(before: string[], after: string[], added: string[]): string[] {
  const left = new Map<string, number>();
  for (const line of added) left.set(line, (left.get(line) ?? 0) + 1);
  // From the end, because what came last is what is new when a line is there twice.
  const news = new Set<number>();
  for (const [index, line] of [...after.entries()].toReversed()) {
    const count = left.get(plain(line)) ?? 0;
    if (count > 0) news.add(index);
    left.set(plain(line), count - 1);
  }
  const changed = [...news, ...moved(before, after)].toSorted((a, b) => a - b);
  const kept = new Set(changed);
  for (const index of changed) {
    for (const at of itemOf(after, index, 'nothing')) kept.add(at);
    const head = news.has(index - 1) ? undefined : headOf(after, index);
    if (head !== undefined) kept.add(head);
  }
  const all = [...kept].toSorted((a, b) => a - b);
  const depth = Math.min(...all.map((index) => depthOf(after[index] ?? '')));
  return all.flatMap((index, nth) => {
    const between = index - (all[nth - 1] ?? index) - 1;
    const from = between > MOST_BETWEEN ? index : index - Math.max(0, between);
    const lines = after.slice(from, index + 1).map((line, at) => {
      const start = news.has(from + at) ? '+ ' : '  ';
      return start + (depthOf(line) < depth ? line.trim() : line.slice(depth));
    });
    return between > MOST_BETWEEN ? ['  …', ...lines] : lines;
  });
}

/** The line with the names of the columns that a row belongs to. */
function headOf(lines: string[], index: number): number | undefined {
  if (!ROW.test(lines[index] ?? '')) return undefined;
  const depth = depthOf(lines[index] ?? '');
  for (let at = index; at >= 0; at--) {
    const line = lines[at] ?? '';
    if (!ROW.test(line) || depthOf(line) !== depth) return undefined;
    if (/^\s*columns\b/.test(line)) return at;
  }
  return undefined;
}

/** Lines that are in another order now. Only the ones that are there once can tell. */
function moved(before: string[], after: string[]): number[] {
  const places = (lines: string[]) => {
    const all = new Map<string, number>();
    for (const [index, line] of lines.entries()) {
      const words = plain(line);
      all.set(words, all.has(words) ? -1 : index);
    }
    return all;
  };
  const [old, now] = [places(before), places(after)];
  const both = [...now].flatMap(([line, to]) => {
    const from = old.get(line) ?? -1;
    return from >= 0 && to >= 0 ? [{ from, to }] : [];
  });
  // The longest run that kept its order stayed where it was. Everything else moved.
  const ends: number[] = [];
  const previous = both.map(({ from }, index) => {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((both[ends[middle] ?? 0]?.from ?? 0) < from) low = middle + 1;
      else high = middle;
    }
    ends[low] = index;
    return ends[low - 1] ?? -1;
  });
  const stayed = new Set<number>();
  for (let at = ends.at(-1) ?? -1; at >= 0; at = previous[at] ?? -1) stayed.add(at);
  return both.flatMap(({ to }, index) => (stayed.has(index) ? [] : [to]));
}

/** Fits whole lines into a number of letters. */
export function cut(lines: string[], max: number): { text: string; left_out: number } {
  const all = lines.join('\n');
  if (all.length <= max) return { text: all, left_out: 0 };
  const end = all.lastIndexOf('\n', max);
  const text = all.slice(0, end > 0 ? end : max);
  return { text, left_out: all.length - text.length };
}

/** As much of a page as fits, from the top. */
export const fitting = (lines: string[], max: number) => cut(folded(lines), max);

/** Fewer lines than this are not worth leaving out. */
const LONG_MENU = 10;
const STAYS = /^\s*(dialog|alertdialog|alert|# )|\b(searchbox|textbox|combobox)\b/;

/**
 * The start of a page. When it doesn't fit, the menus above the content are the first to go. What
 * may be in the way stays, and so do fields, because the box to search with is often up there.
 */
export function startOf(lines: string[], max: number): { text: string; left_out: number } {
  const all = folded(lines);
  const start = cut(all, max);
  const main = all.findIndex((line) => /^\s*main\b/.test(line));
  if (start.left_out === 0 || main < LONG_MENU) return start;
  const kept: string[] = [];
  let inside = Number.POSITIVE_INFINITY;
  for (const line of all.slice(0, main)) {
    if (depthOf(line) <= inside)
      inside = STAYS.test(line) ? depthOf(line) : Number.POSITIVE_INFINITY;
    if (depthOf(line) >= inside) kept.push(line.slice(inside));
  }
  const left = main - kept.length;
  if (left < LONG_MENU) return start;
  const menus = `(${left} lines of menus above this: look shows them)`;
  const { text } = cut([...kept, menus, ...all.slice(main)], max);
  return { text, left_out: all.join('\n').length - text.length + menus.length + 1 };
}

/** Letters. Enough to decide if there is more to look at. */
export const START_OF_PAGE = 6000;
/** Lines that are gone. What came instead says more, when there is any. */
const MOST_GONE = 20;
const FEW_GONE = 5;

/** What to tell about a change: enough to not have to look again. */
export function brief({ gone, now }: Pick<Difference, 'gone' | 'now'>, max = START_OF_PAGE) {
  const few = gone.slice(0, now.length > 0 ? FEW_GONE : MOST_GONE);
  const { text, left_out } = fitting(now, max);
  return { now: text, left_out, gone: few, more_gone: gone.length - few.length };
}

export const NO_CHANGE = { now: '', gone: [], more_gone: 0 };
