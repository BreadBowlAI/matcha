/** One line of a page outline, with everything inside it. */
export interface Node {
  role: string;
  name: string;
  /** Things like [e3] [checked]. */
  marks: string;
  text: string;
  children: Node[];
}

const LINE = /^(\/?[\w-]+)( "(?:[^"\\]|\\.)*"| \/.*?\/)?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/;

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
 * Links to the same site as `address` become paths, like /about.
 */
export function tidy(outline: string, address?: string): string[] {
  return readOutline(outline)
    .flatMap((node) => shrink(node, address))
    .flatMap((node) => print(node, 0));
}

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
  if (!role) return { role: 'text', name: '', marks: '', text: plain, children: [] };
  return { role, name, marks, text: readText(text), children: [] };
}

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
const ROW = /^\s*(?:row|columns)(?: \[(\w+)\])?: /;

/** A table row as one line: "row [e4]: Tea | $7 | link "Buy" [e8]". Undefined when it holds more. */
function rowOf({ role, marks, children }: Node, address: string | undefined): Node | undefined {
  if (role !== 'row' || children.length < 2) return undefined;
  if (!children.every((cell) => cells.has(cell.role))) return undefined;
  const parts = children.map((cell) => {
    const lines = shrink(cell, address).flatMap((node) => print(node, 0));
    const isText = cell.children.length === 0 && !cell.marks.includes('cursor=pointer');
    const text = unquote(cell.name.trim()).replaceAll('\\"', '"') || cell.text;
    return isText ? [text] : lines;
  });
  if (parts.some((lines) => lines.length > 1)) return undefined;
  const isHead = children.every((cell) => cell.role === 'columnheader');
  return {
    ...{ role: isHead ? 'columns' : 'row', name: '', children: [] },
    marks: marks.replace(' [cursor=pointer]', '').replace('[ref=', '['),
    text: parts.map(([one]) => one || '-').join(BETWEEN),
  };
}

/** What stands on a line. Several things, when it is a table row. */
const partsOf = (line: string) =>
  ROW.test(line) ? line.replace(ROW, '').split(BETWEEN) : [line.trim()];

/** The words about the thing with this ref. */
export function lineOf(lines: string[], ref: string): string | undefined {
  const line = lines.find((one) => one.includes(`[${ref}]`));
  if (line === undefined || ROW.exec(line)?.[1] === ref) return line?.trim();
  return partsOf(line).find((part) => part.includes(`[${ref}]`));
}

function shrink(node: Node, address: string | undefined): Node[] {
  const row = rowOf(node, address);
  if (row) return /[^-| ]/.test(row.text) ? [row] : [];
  const url = node.children.find((child) => child.role === '/url')?.text;
  const to = url && shorten(url, address);
  const children = joined(node.children)
    .filter((child) => child.role !== '/url')
    // A frame is another page, with an address we don't know here.
    .flatMap((child) => shrink(child, node.role === 'iframe' ? undefined : address))
    // A link called "Home" doesn't need the word "Home" inside it as well.
    .filter((child) => !(isPlain(child) && node.name.includes(child.text)));
  const clickable = node.marks.includes('[cursor=pointer]') || actionable.has(node.role);
  const isBox = boxes.has(node.role);
  const isGroup = groups.has(node.role);
  const marks = node.marks.replace(' [cursor=pointer]', '').replace('[ref=', '[');
  const small = {
    ...node,
    // Chromium names a table row after everything in it. Saying it all twice helps nobody.
    name: (isBox || isGroup) && isRepeated(node.name, children) ? '' : node.name,
    text: isBox && SEPARATOR.test(node.text) ? '' : node.text,
    marks: to ? `${marks} -> ${to}` : marks,
    children,
  };
  if (small.name || small.text || clickable) return [small];
  if (isBox) return children;
  if (isGroup) return children.length > 1 ? [small] : children;
  return [small];
}

/** Words that only look different: bold, slanted, or like code. */
const styled = new Set(
  'text strong emphasis code superscript subscript mark time insertion deletion'.split(' '),
);
const isWords = ({ role, name, marks, text, children }: Node) =>
  styled.has(role) && !name && text !== '' && !marks.includes('cursor=pointer') && !children.length;

/** "**2** items left" is one sentence. Chromium gives it in two parts, and then nobody finds it. */
function joined(children: Node[]): Node[] {
  const all: Node[] = [];
  for (const child of children) {
    const before = all.at(-1);
    if (!before || !isWords(before) || !isWords(child)) {
      all.push(child);
      continue;
    }
    const isTight =
      child.role.endsWith('script') ||
      /^[,.;:!?)\]%’]/.test(child.text) ||
      /[([$€£#]$/.test(before.text);
    const text = before.text + (isTight ? '' : ' ') + child.text;
    all[all.length - 1] = { role: 'text', name: '', marks: '', text, children: [] };
  }
  return all;
}

const isPlain = ({ role, name, marks, children }: Node) =>
  boxes.has(role) && !name && !marks.includes('cursor=pointer') && children.length === 0;

function isRepeated(name: string, children: Node[]): boolean {
  const inside = children.flatMap((child) => print(child, 0)).join('\n');
  return (
    name !== '' &&
    unquote(name.trim())
      .split(/\s+/)
      .every((word) => inside.includes(word))
  );
}

function print({ role, name, marks, text, children }: Node, depth: number): string[] {
  const start = role === 'text' ? `${text}` : `${role}${name}${marks}${text ? `: ${text}` : ''}`;
  return [`${'  '.repeat(depth)}${start}`, ...children.flatMap((child) => print(child, depth + 1))];
}

function shorten(link: string, address: string | undefined): string {
  if (/^javascript:/i.test(link)) return '';
  const url = address ? URL.parse(link, address) : null;
  if (!url || !address) return link;
  return url.origin === new URL(address).origin ? url.pathname + url.search + url.hash : url.href;
}

export const unquote = (text: string) => text.replace(/^"(.*)"$/, '$1');

const MOST_AROUND = 8;
const depthOf = (line: string) => line.length - line.trimStart().length;

/** Keeps the lines that match, what they are inside of, and the lines right around them. */
export function narrow(
  lines: string[],
  options: { find?: string | string[] | undefined; actions?: boolean },
) {
  const find = [options.find ?? []].flat().map((one) => one.toLowerCase());
  if (find.length === 0 && !options.actions) return lines;
  const isFound = (line: string) => find.some((one) => line.toLowerCase().includes(one));
  const kept = new Set<number>();
  const inside: number[] = [];
  /** The line with the names of the columns, and if someone looks for one of those. */
  let head: { index: number; isFound: boolean } | undefined;
  for (const [index, line] of lines.entries()) {
    while (inside.length > 0 && depthOf(lines[inside.at(-1) ?? 0] ?? '') >= depthOf(line)) {
      inside.pop();
    }
    const roles = partsOf(line).map((part) => /^[\w-]+/.exec(part)?.[0] ?? '');
    const matches =
      (!options.actions || roles.some((role) => actionable.has(role))) &&
      (find.length === 0 || isFound(line));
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
    const around = options.actions || ROW.test(line) ? [] : [index - 1, ...next];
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

/**
 * The heading of a page, and the few lines that best fit each word. What a page says about
 * something is short, so short lines come before text that happens to use the word.
 */
export function linesWith(lines: string[], words: string[]): string[] {
  const kept = new Set<number>();
  const keep = (index: number, isLabel: boolean) => {
    const depth = depthOf(lines[index] ?? '');
    kept.add(index);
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
      .trim(),
  );
  for (const [index, line] of lines.entries()) if (line.includes('[level=1]')) keep(index, false);
  for (const word of words) {
    const wanted = word.toLowerCase();
    const whole = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(wanted)}(?![\\p{L}\\p{N}])`, 'iu');
    const all = said.map((_, index) => index);
    const exact = all.filter((index) => whole.test(said[index] ?? ''));
    const found = exact.length > 0 ? exact : all.filter((index) => isIn(said[index], wanted));
    const best = found.toSorted((a, b) => (said[a]?.length ?? 0) - (said[b]?.length ?? 0));
    for (const index of best.slice(0, MOST_LINES)) {
      const plain = (said[index] ?? '').replace(/^[\w-]+(?= "|: )/, '').toLowerCase();
      const rest = plain.replace(wanted, '').replaceAll(/[^\p{L}\p{N}]/gu, '');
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
const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What is new, and what is gone. Moving the keyboard focus doesn't count. */
export function compare(before: string[], after: string[]): { added: string[]; gone: string[] } {
  const plain = (line: string) => line.trim().replace(' [active]', '');
  const minus = (from: string[], take: string[]) => {
    const left = new Map<string, number>();
    for (const line of take) left.set(plain(line), (left.get(plain(line)) ?? 0) + 1);
    return from.map(plain).filter((line) => {
      const count = left.get(line) ?? 0;
      left.set(line, count - 1);
      return count <= 0;
    });
  };
  return { added: minus(after, before), gone: minus(before, after) };
}

/** Fits whole lines into a number of letters. */
export function cut(lines: string[], max: number): { text: string; left_out: number } {
  const all = lines.join('\n');
  if (all.length <= max) return { text: all, left_out: 0 };
  const end = all.lastIndexOf('\n', max);
  const text = all.slice(0, end > 0 ? end : max);
  return { text, left_out: all.length - text.length };
}
