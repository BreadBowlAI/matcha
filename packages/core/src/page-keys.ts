// A page that nobody opened, like the answer to a question. There is no outline of it, and its words still say what
// is a secret, just as they do on a page that someone looks at.

import { unescaped } from '@matcha/manifest';
import type { ToHide } from './hide.ts';
import { keysOn, type NewKey, newKeysIn } from './new-keys.ts';

/** Whatever is in these is code, also when it looks like a page. */
const CODE = /^(?:script|style)$/;
/** Words in these belong to the sentence around them. */
const INLINE =
  /^(?:abbr|b|bdi|bdo|cite|code|data|del|dfn|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)$/;
const TAG = /<(\/?)([a-z][\w-]*)/iy;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
/** Attributes that say how it looks, or where it leads. */
const NO_VALUE = /^(?:class|style|d|href|src|srcset|action|on.*)$/;
/** What a field is called. */
const NAMES = ['name', 'id', 'aria-label', 'placeholder', 'title'];
/** People see what is in all others. */
const UNSEEN = /^(?:hidden|checkbox|radio|submit|button|reset|image)$/i;
/** The name of the thing that has the secret, like "data-key-id". */
const IS_ID = /(?:^|[-_])(?:id|ids|uuid|name|type)$/i;
/** Tables in tables. Nobody reads any deeper, and each line has to say how deep it is. */
const MOST_INSIDE = 20;
/** Letters. No key is longer, and a picture can stand in an attribute. */
const MOST = 20_000;

/**
 * Only what the page calls a secret. A program reads ids too, and on a page that nobody looks at, nothing else would
 * tell them apart. `passwords` are what stands in the fields for one.
 */
export function newKeysInPage(
  html: string,
  known: ToHide[] = [],
): { keys: NewKey[]; passwords: string[] } {
  const { lines, passwords, called } = written(html);
  const all = [
    ...keysOn(lines.join('\n'), known).keys,
    ...called.flatMap(({ name, value }) => newKeysIn(value, name, known)),
  ];
  return { keys: all.filter(({ isSure }) => isSure), passwords };
}

interface Written {
  /** What people see of it, like in an outline. */
  lines: string[];
  passwords: string[];
  /** What only code sees, with its name. */
  called: { name: string; value: string }[];
}

function written(html: string): Written {
  const all: Written = { lines: [], passwords: [], called: [] };
  let inside: string[] = [];
  let [words, link] = ['', ''];
  const depth = () => '  '.repeat(inside.length);
  const quoted = (text: string) => JSON.stringify(text.replaceAll(/\s+/g, ' ').trim());
  const say = (line: string) => all.lines.push(`${depth()}- ${line}`);
  /** What was said until here is one thing. */
  const end = (role = 'text') => {
    const text = unescaped(words);
    words = '';
    if (!text.trim()) return;
    say(role === 'text' ? `text: ${quoted(text)}` : `${role} ${quoted(text)}`);
    if (role === 'link') all.lines.push(`${depth()}  - /url: ${link}`);
  };
  const begins = (tag: string, more: string) => {
    if (!INLINE.test(tag)) end();
    if ((tag === 'table' || tag === 'tr') && inside.length < MOST_INSIDE) {
      say(tag === 'table' ? 'table:' : 'row:');
      inside.push(tag);
    }
    const its = attributesIn(more);
    if (tag === 'a') link = its.get('href') ?? '';
    const names = NAMES.map((name) => its.get(name) ?? '').join(' ');
    const type = its.get('type') ?? '';
    if (tag === 'textarea') say(`text: ${quoted(names)}`);
    for (const [name, value] of its) {
      if (!value || value.length > MOST || NO_VALUE.test(name)) continue;
      const isValue = name === 'value' || name === 'content';
      if (isValue && tag === 'input' && !UNSEEN.test(type)) {
        if (/^password$/i.test(type)) all.passwords.push(value);
        say(`textbox ${quoted(names)}: ${quoted(value)}`);
      } else if (!IS_ID.test(name)) all.called.push({ name: isValue ? names : name, value });
    }
  };
  const ends = (tag: string) => {
    if (INLINE.test(tag)) return;
    const isHeading = /^h[1-6]$/.test(tag);
    end(isHeading ? 'heading' : tag === 'th' ? 'columnheader' : tag === 'a' ? 'link' : 'text');
    const at = inside.lastIndexOf(tag);
    if (at >= 0) inside = inside.slice(0, at);
  };
  for (const piece of piecesIn(html)) {
    if ('text' in piece) words += piece.text;
    else if (piece.isEnd) ends(piece.tag);
    else begins(piece.tag, piece.more);
  }
  end();
  return all;
}

const attributesIn = (more: string) =>
  new Map(
    [...more.matchAll(ATTRIBUTE)].map(([, name = '', inTwo, inOne, bare]) => [
      name.toLowerCase(),
      unescaped(inTwo ?? inOne ?? bare ?? ''),
    ]),
  );

/** Where the ">" of a tag is. One in quotes is only a letter. */
function endOfTag(html: string, from: number): number {
  const sign = /["'>]/g;
  sign.lastIndex = from;
  for (let found = sign.exec(html); found; found = sign.exec(html)) {
    if (found[0] === '>') return found.index;
    const end = html.indexOf(found[0], sign.lastIndex);
    if (end < 0) return -1;
    sign.lastIndex = end + 1;
  }
  return -1;
}

type Piece = { text: string } | { tag: string; more: string; isEnd: boolean };

/** Goes through it once. A page can be made so that a pattern for all of it would never come to an end. */
function* piecesIn(html: string): Generator<Piece> {
  let at = 0;
  const after = (sign: string) => {
    const end = html.indexOf(sign, at);
    at = end < 0 ? html.length : end + sign.length;
  };
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next !== at) yield { text: html.slice(at, next < 0 ? undefined : next) };
    if (next < 0) return;
    at = next;
    if (html.startsWith('<!--', at)) after('-->');
    else if (/^<[!?]/.test(html.slice(at, at + 2))) after('>');
    else if (!/^<\/?[a-z]/i.test(html.slice(at, at + 3))) {
      yield { text: '<' };
      at += 1;
    } else {
      TAG.lastIndex = at;
      const [all = '', slash, name = ''] = TAG.exec(html) ?? [];
      const last = endOfTag(html, at + all.length);
      // It never ends, so all of the rest is in it.
      if (last < 0) return;
      const tag = name.toLowerCase();
      yield { tag, more: html.slice(at + all.length, last), isEnd: slash === '/' };
      at = last + 1;
      if (slash || !CODE.test(tag)) continue;
      const end = html.slice(at).search(tag === 'script' ? /<\/script\s*>/i : /<\/style\s*>/i);
      if (end < 0) return;
      at += end;
    }
  }
}
