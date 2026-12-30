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
  name?: string | undefined;
  value: string;
  isExported: boolean;
}

const PART =
  /[^\S\n]*(?:(export[^\S\n]+)?([A-Za-z_][\w.-]*)[^\S\n]*=[^\S\n]*("(?:\\[\s\S]|[^"\\])*"|'[^']*'|`[^`]*`|)([^\n]*)|#[^\n]*|)(?:\n|$)/y;

/** Reads a .env file, or says that it is none. It never repeats a line, because that may be a key. */
export function partsOf(text: string, file: string): Part[] {
  const parts: Part[] = [];
  PART.lastIndex = 0;
  for (let at = 0; at < text.length; at = PART.lastIndex) {
    const found = PART.exec(text);
    if (!found) {
      const line = text.slice(0, at).split('\n').length;
      throw new UsageError(
        `${file} is not a .env file: line ${line} is no NAME=value. Nothing was written.`,
        'help secret write',
      );
    }
    const [all, exported, name, quoted = '', rest = ''] = found;
    const value = quoted ? quoted.slice(1, -1) : rest.replace(/(^|\s)#.*$/, '').trim();
    parts.push({ text: all, name, value, isExported: exported !== undefined });
  }
  return parts;
}

/** Nobody misses these: nothing at all, or the name of a secret, for "exec". */
const isFree = (value: string) => value === '' || /^\[secret: [^\]]+\]$/.test(value);

/** Those that have another value in the file, which nobody could get back. */
export const lostIn = (parts: Part[], keys: FileKey[]): string[] =>
  keys
    .filter(({ variable, value }) =>
      parts.some((part) => part.name === variable && part.value !== value && !isFree(part.value)),
    )
    .map(({ variable }) => variable);

/** The file with the keys in it. Everything else stays as it is, and in its place. */
export function withKeys(parts: Part[], keys: FileKey[]): string {
  const named = parts.filter(({ name }) => name);
  const end = parts.some(({ text }) => text.endsWith('\r\n')) ? '\r\n' : '\n';
  // A file like .envrc is run by a shell, and there a line without "export" reaches no program.
  const isShell = named.length > 0 && named.every(({ isExported }) => isExported);
  const line = (key: FileKey, isExported: boolean) =>
    `${isExported ? 'export ' : ''}${key.variable}=${written(key)}${end}`;
  const left = new Map(keys.map((key) => [key.variable, key]));
  const lines = parts.flatMap(({ text, name = '', isExported }) => {
    const key = keys.find(({ variable }) => variable === name);
    if (!key) return text;
    // Programs don't agree on which of two lines counts, so there is only one afterwards.
    return left.delete(name) ? line(key, isExported) : [];
  });
  const before = lines.join('');
  const gap = left.size > 0 && before !== '' && !before.endsWith('\n') ? end : '';
  return before + gap + [...left.values()].map((key) => line(key, isShell)).join('');
}

/** Tools read quotes in different ways, so a value only gets them when it needs them. */
function written({ value, secret }: FileKey): string {
  if (/^[\w./:@%+,=-]+$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!/["\\$`]/.test(value)) return `"${value}"`;
  throw new MatchaError(
    'NOT_SUPPORTED',
    `${secret} has signs in it that a .env file can't hold. Nothing was written. A program can use it without a file.`,
    { next: 'help exec' },
  );
}
