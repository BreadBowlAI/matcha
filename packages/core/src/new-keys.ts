import {
  decoded,
  eachKey,
  FORM,
  hideTokens,
  isRandom,
  lettersIn,
  looksLike,
  shapes,
} from './hide.ts';
import { dataIn, linesOf, type Node, nameOf, readOutline } from './outline.ts';

/** A secret that shows somewhere, and that has no name yet. */
export interface NewKey {
  value: string;
  /** Like "48 letters", or "looks like a GitHub token". */
  what: string;
  /** It has a known shape, or words beside it that say so. The others can turn out to be an id. */
  isSure: boolean;
  /**
   * Hidden for its name only, like "token" in data. What it says can be an ordinary word, so it is not
   * hidden in other places.
   */
  isCalled?: boolean;
}

/** One that shows on a page. */
export interface KeyOnPage extends NewKey {
  /**
   * For a page inside this one: a ref in there, to find out which page that is. Empty when it has
   * none.
   */
  frame?: string | undefined;
}

/** All that looks like a key in a text. */
export function randomIn(text: string): string[] {
  const found: string[] = [];
  eachKey(text, (key) => {
    found.push(key);
    return key;
  });
  return found;
}

/** Letters. Words this close to a key can be about it. */
const [BEFORE, AFTER] = [150, 60];
/** As a word, or as the end of one in code, like in "apiKey" and "API_KEY". */
const SAYS_SO = [
  /(?<![a-z])(?:key|secret|token|passw(?:or)?d|passphrase|passcode|credential)s?(?![a-z])/i,
  /[a-z](?:Key|Secret|Token|Password)(?![a-z])/,
];
/** Do these words call something a secret? */
export const saysSo = (words: string): boolean => SAYS_SO.some((pattern) => pattern.test(words));

/** Some setup keys have no number in them. Then only standing alone tells them from words. */
const ONLY_GROUPS = /^(?:(?:[a-z2-7]{4} ){3,20}[a-z2-7]{1,4}|(?:[A-Z2-7]{4} ){3,20}[A-Z2-7]{1,4})$/;
const COMMON =
  /\b(?:also|been|code|copy|does|each|find|from|have|here|home|into|just|like|make|more|need|only|open|over|some|than|that|them|then|they|this|time|used|very|what|when|will|with|work|your)\b/i;
/** Words have vowels in them. */
const NO_WORD = /(?<![a-z])[b-df-hj-np-tv-xz]{4}(?![a-z])/i;

function takeShapes(text: string): { found: NewKey[]; rest: string } {
  const found: NewKey[] = [];
  let rest = text;
  for (const [label, pattern] of shapes) {
    rest = rest.replace(pattern, (value) => {
      // A page does not keep the ends of the lines in a private key, and it needs those.
      if (!/\s/.test(value)) found.push({ value, what: looksLike(label), isSure: true });
      return ' ';
    });
  }
  return { found, rest };
}

/** Only those that everyone knows by their shape. */
export const withShapeIn = (text: string): NewKey[] => takeShapes(text).found;

/** The secrets in a text, each one as a whole, so that they can be saved. */
export function newKeysIn(text: string, around = ''): NewKey[] {
  const { found, rest } = takeShapes(text);
  const alone = rest.trim();
  const isGroups =
    ONLY_GROUPS.test(alone) &&
    /[a-z]/i.test(alone) &&
    !COMMON.test(alone) &&
    (NO_WORD.test(alone) || saysSo(around));
  const keys = isGroups ? [alone] : randomIn(rest);
  const [only = '', ...others] = keys;
  let from = 0;
  return found.concat(
    (only && others.length === 0 ? [toItsEnd(only, alone)] : keys).map((value) => {
      const at = Math.max(from, rest.indexOf(value, from));
      from = at + value.length;
      const beside = `${around} ${rest.slice(Math.max(0, at - BEFORE), at)} ${rest.slice(from, from + AFTER)}`;
      return { value, what: lettersIn(value), isSure: saysSo(beside) };
    }),
  );
}

/** What stands alone is a key to the last letter. In a sentence, the "." after it is not. */
function toItsEnd(key: string, text: string): string {
  const word = text.replace(/^(["'`])(.*)\1$/s, '$2');
  if (/[\s"'`()[\]{}<>,;]|:\/\//.test(word) || FORM.test(word)) return key;
  const from = word.indexOf(key);
  return /[:=]$/.test(word.slice(0, from)) ? word.slice(from) : word;
}

/**
 * The secrets in data: those with a known shape, and those that are called one. Data is full of ids,
 * and it says what each thing is, so nothing else has to be guessed.
 */
export function newKeysInData(text: string): NewKey[] {
  const found = new Map(withShapeIn(text).map((key) => [key.value, key]));
  hideTokens(text, (value) => {
    if (found.has(value)) return '';
    const isCalled = !isRandom(value);
    const key = { value, what: lettersIn(value), isSure: true };
    found.set(value, isCalled ? { ...key, isCalled } : key);
    return '';
  });
  return [...found.values()];
}

/**
 * The secrets on a page, and what looks like one but is only an id: a link that has its own words in
 * its address leads to that thing, and nobody does that with a secret. In data, everything is an id
 * that is not called anything else.
 */
export function keysOn(outline: string): { keys: KeyOnPage[]; ids: string[] } {
  const roots = readOutline(outline);
  const data = dataIn(roots);
  if (data !== undefined) {
    const rest = hideTokens(data);
    return { keys: newKeysInData(data), ids: randomIn((linesOf(rest) ?? [rest]).join('\n')) };
  }
  const ids: string[] = [];
  const keys: KeyOnPage[] = [];
  let heading = '';
  let before = '';
  /** What comes after these can still say what they are. */
  let last: KeyOnPage[] = [];
  const read = (text: string, node: Node, columns: string, frame?: string) => {
    if (!text) return;
    if (saysSo(text.slice(0, AFTER))) for (const key of last) key.isSure = true;
    const to = node.children.find(({ role }) => role === '/url')?.text ?? '';
    const isId = (value: string) =>
      !text.includes('://') && (to.includes(value) || decoded(to).includes(value));
    const all = newKeysIn(text, `${heading} ${columns} ${before.slice(-BEFORE)}`);
    for (const { value } of all) if (isId(value)) ids.push(value);
    last = all.filter(({ value }) => !isId(value)).map((key) => ({ ...key, frame }));
    keys.push(...last);
    before = `${before.slice(-BEFORE)} ${text}`;
  };
  const visit = (node: Node, columns: string, frame?: string): void => {
    // An address or a hint. Those are often long, and rarely what is new.
    if (node.role.startsWith('/')) {
      keys.push(...withShapeIn(node.text).map((key) => ({ ...key, frame })));
      return;
    }
    const inside = frame === undefined ? undefined : (REF.exec(node.marks)?.[1] ?? frame);
    const name = nameOf(node);
    if (node.role === 'heading') heading = name || node.text;
    // In a long table, what a column holds is said far away.
    const over = node.role === 'table' ? wordsOf(node.children[0], columns) : columns;
    read(name, node, over, inside);
    read(node.text, node, over, inside);
    for (const child of node.children) {
      visit(child, over, node.role === 'iframe' ? '' : inside);
    }
  };
  for (const node of roots) visit(node, '');
  return { keys, ids };
}
const REF = /\[ref=(f\d+e\d+)\]/;

/** The first words of a table, or what is known already. */
function wordsOf(node: Node | undefined, known: string): string {
  let words = '';
  const add = (one: Node) => {
    if (words.length > BEFORE) return;
    if (one.role === 'columnheader') words += ` ${nameOf(one) || one.text}`;
    one.children.forEach(add);
  };
  if (node) add(node);
  return words || known;
}
