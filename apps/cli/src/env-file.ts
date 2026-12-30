import { parseEnv } from 'node:util';
import { MatchaError } from '@matcha/protocol';
import { UsageError } from './words.ts';

/** A key on its way into a file. */
export interface FileKey {
  variable: string;
  secret: string;
  value: string;
}

/** A line of a .env file. It is more than one when what is in quotes goes on below. */
interface Part {
  text: string;
  /** Missing when the line says nothing, like a comment. */
  name?: string;
  value: string;
  isExported: boolean;
  /** What someone wrote after the value, with the space before it. */
  comment: string;
}

const NAME = /[^\S\n]*(export[^\S\n]+)?(\w[\w.-]*)[^\S\n]*=/y;
/**
 * Only a comment may come after the last quote. Otherwise it is not the last one, or the quotes are
 * part of the value: DIR="C:\data\" is all of it. One line comes before many, also when that means
 * that a quote is never closed, or the lines below would go with it.
 */
const QUOTED =
  /[^\S\n]*(["'`])(?:[^\n]*?|(?:\\\1|(?!\1)[\s\S])*?)\1(?=[^\S\n]*(?:#[^\n]*)?(?:\n|$))/y;
/** The way of "dotenv", which many programs use: a \" is never the last quote, when there is another. */
const LONGEST = /[^\S\n]*(["'`])(?:\\\1|(?!\1)[\s\S])*\1(?=[^\S\n]*(?:#[^\n]*)?(?:\n|$))/y;
const REST = /[^\n]*(?:\n|$)/y;
const NOTHING = /[^\S\n]*(?:#[^\n]*)?(?:\n|$)/y;

/** Reads a .env file, or says that it is none. It never repeats a line, because that may be a key. */
export function partsOf(text: string, file: string, quotes = QUOTED): Part[] {
  const parts: Part[] = [];
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found) at = pattern.lastIndex;
    return found;
  };
  while (at < text.length) {
    const start = at;
    if (take(NOTHING)) {
      parts.push({ text: text.slice(start, at), value: '', isExported: false, comment: '' });
      continue;
    }
    const [head, exported, name] = take(NAME) ?? [];
    if (!head || !name) {
      const line = text.slice(0, at).split('\n').length;
      throw new UsageError(
        `${file} is not a .env file: line ${line} is no NAME=value. Nothing was written.`,
        'help secret write',
      );
    }
    const quoted = take(quotes)?.[0].trim();
    const [rest = ''] = take(REST) ?? [];
    const comment = /(?:^|\s)\s*#[^\n]*/.exec(rest)?.[0].trimEnd() ?? '';
    const plain = comment ? rest.slice(0, rest.indexOf(comment)) : rest;
    const value = quoted?.slice(1, -1) ?? plain.trim();
    // Node takes the next line for the value of "A= ", so there the space goes.
    const isBare = quoted === undefined && value === '' && comment === '';
    const all = isBare ? head + endOf(rest) : text.slice(start, at);
    parts.push({ text: all, name, value, isExported: exported !== undefined, comment });
  }
  return parts;
}

const endOf = (text: string) => /\r?\n?$/.exec(text)?.[0] ?? '';

/** Nobody misses these: nothing at all, or the name of a secret, for "exec". */
const isFree = (value: string) => value === '' || /^\[secret: [^\]]+\]$/.test(value);

/** Those that have another value in the file, which nobody could get back. */
export const lostIn = (parts: Part[], keys: FileKey[]): string[] =>
  keys
    .filter(({ variable, value }) =>
      parts.some((part) => part.name === variable && part.value !== value && !isFree(part.value)),
    )
    .map(({ variable }) => variable);

/** Tools read quotes in different ways, so a value only gets them when it needs them. */
const PLAIN = /^[\w./:@%+,=-]+$/;
const QUOTES = ["'", '"'];

/** The file with the keys in it. Everything else stays as it is, and in its place. */
export function withKeys(parts: Part[], keys: FileKey[], file: string): string {
  const before = parts.map(({ text }) => text).join('');
  // Which quotes a key gets can matter to another line, when that has one that is never closed.
  const ways = [QUOTES, QUOTES.toReversed()];
  for (const quotes of ways) {
    const text = filled(parts, keys, quotes);
    if (isRight(before, text, keys, file)) return text;
  }
  const odd = keys.find((key) =>
    ways.every((quotes) => !isRight('', filled([], [key], quotes), [key], file)),
  );
  throw new MatchaError(
    'NOT_SUPPORTED',
    odd
      ? `${odd.secret} has signs in it that a .env file can't hold. Nothing was written. A program can use it without a file.`
      : `With this in it, programs would read other lines of ${file} in another way. So nothing was written. Is there a quote in it that is never closed? A person can look. Or pick another file.`,
    { next: odd ? 'help exec' : 'help secret write' },
  );
}

function filled(parts: Part[], keys: FileKey[], quotes: string[]): string {
  const named = parts.filter(({ name }) => name);
  const end = parts.some(({ text }) => text.endsWith('\r\n')) ? '\r\n' : '\n';
  // A file like .envrc is run by a shell, and there a line without "export" reaches no program.
  const isShell = named.length > 0 && named.every(({ isExported }) => isExported);
  const line = ({ variable, value }: FileKey, isExported: boolean, comment = '') => {
    const quote = PLAIN.test(value) ? '' : (quotes.find((one) => !value.includes(one)) ?? "'");
    const note = comment && !/^\s/.test(comment) ? ` ${comment}` : comment;
    return `${isExported ? 'export ' : ''}${variable}=${quote}${value}${quote}${note}${end}`;
  };
  const left = new Map(keys.map((key) => [key.variable, key]));
  const lines = parts.flatMap(({ text, name = '', isExported, comment }) => {
    const key = keys.find(({ variable }) => variable === name);
    if (!key) return text;
    // Programs don't agree on which of two lines counts, so there is only one afterwards.
    return left.delete(name) ? line(key, isExported, comment) : [];
  });
  const before = lines.join('');
  const gap = left.size > 0 && before !== '' && !before.endsWith('\n') ? end : '';
  return before + gap + [...left.values()].map((key) => line(key, isShell)).join('');
}

/**
 * Reads it back in the ways that programs do. Each key has to be there, and every other name has to
 * have what it had, in one of these ways at least.
 */
function isRight(before: string, after: string, keys: FileKey[], file: string): boolean {
  // In these a shell, or a tool that reads like one, puts something else.
  if (keys.some(({ value }) => value.includes("'") && /["\\$`]/.test(value))) return false;
  const given = Object.fromEntries(keys.map(({ variable, value }) => [variable, value]));
  const was = READERS.map((read) => read(before, file));
  return READERS.map((read) => read(after, file)).every((now) =>
    Object.keys(Object.assign({}, ...was, now, given)).every((name) =>
      name in given ? now[name] === given[name] : was.some((old) => old[name] === now[name]),
    ),
  );
}

const valuesIn = (text: string, file: string, quotes: RegExp): NodeJS.Dict<string> =>
  Object.fromEntries(
    partsOf(text, file, quotes).flatMap(({ name, value }) => (name ? [[name, value]] : [])),
  );
const READERS: ((text: string, file: string) => NodeJS.Dict<string>)[] = [
  (text) => parseEnv(text),
  (text, file) => valuesIn(text, file, QUOTED),
  (text, file) => valuesIn(text, file, LONGEST),
];
