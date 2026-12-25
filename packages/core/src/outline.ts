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

function shrink(node: Node, address: string | undefined): Node[] {
  const url = node.children.find((child) => child.role === '/url')?.text;
  const to = url && shorten(url, address);
  const children = node.children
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
  for (const [index, line] of lines.entries()) {
    while (inside.length > 0 && depthOf(lines[inside.at(-1) ?? 0] ?? '') >= depthOf(line)) {
      inside.pop();
    }
    const role = /^\s*([\w-]+)/.exec(line)?.[1] ?? '';
    const matches =
      (!options.actions || actionable.has(role)) && (find.length === 0 || isFound(line));
    // The words "Your name" and the field they belong to are often separate lines. So are the
    // word "Color" and the buttons under it.
    const next = [index + 1];
    for (let at = index + 2; at < lines.length && next.length < MOST_AROUND; at++) {
      if (depthOf(lines[at] ?? '') <= depthOf(lines[index + 1] ?? '')) break;
      next.push(at);
    }
    const around = options.actions ? [] : [index - 1, ...next];
    // With only --actions, the boxes around a button add little.
    if (matches)
      for (const at of find.length > 0 ? [...inside, ...around, index] : [index]) kept.add(at);
    inside.push(index);
  }
  return lines.filter((_, index) => kept.has(index));
}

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
