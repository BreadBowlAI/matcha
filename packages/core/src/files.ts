import { type ForPage, type FromPage, MatchaError } from '@matcha/protocol';
import { hide, hideTokens, SHORTEST_SECRET, shapes, type ToHide, writtenAs } from './hide.ts';
import { CALLED_TOKEN } from './spots.ts';

/** Files travel in base64, and that takes each byte as one letter. */
const lettersOf = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(at, at + 8192)));
  }
  return parts.join('');
};

/** What a file says, when it is plain text. Nearly all programs write UTF-8, and Excel also UTF-16. */
export function textIn(letters: string): string | undefined {
  const bytes = new Uint8Array(letters.length);
  for (let at = 0; at < letters.length; at++) bytes[at] = letters.charCodeAt(at);
  const kind = letters.startsWith('\xff\xfe') ? 'utf-16le' : 'utf-8';
  try {
    const text = new TextDecoder(kind, { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes('\0') ? undefined : text;
  } catch {
    return undefined;
  }
}

/** Windows writes each letter with a zero after it. */
const wide = (text: string) =>
  text
    .split('')
    .map((unit) => String.fromCharCode(unit.charCodeAt(0) & 255, unit.charCodeAt(0) >> 8))
    .join('')
    .slice(0, -1);

/** Names of the secrets that are in there as they are. What is packed, like in a zip, can't be seen. */
const heldIn = (letters: string, secrets: ToHide[]): string[] => {
  const isIn = ({ value }: ToHide) =>
    value.length >= SHORTEST_SECRET &&
    [...writtenAs(value).map(lettersOf), wide(value)].some((way) => letters.includes(way));
  return [...new Set(secrets.filter(isIn).map(({ name }) => name))];
};

/**
 * A file on its way out. Secrets are swapped for their names when it is text. In anything else
 * that would break the file, so then it stays here.
 */
export function safeFile(
  file: FromPage,
  secrets: ToHide[],
): FromPage | { name: string; problem: string } {
  const { name, data } = file;
  const letters = atob(data);
  const text = textIn(letters);
  if (text === undefined) {
    const held = heldIn(letters, secrets);
    if (held.length === 0) return file;
    return {
      name,
      problem: `${name} has a secret in it (${held.join(', ')}), and only in plain text that can be taken out. So it was not saved.`,
    };
  }
  const { value, names } = hide(text, secrets);
  const safe = hideTokens(value);
  if (names.length === 0 && safe === value) return file;
  const swapped = lettersOf(safe);
  const hidden = [...names, ...(safe === value ? [] : [CALLED_TOKEN])];
  return { name, data: btoa(swapped), size: swapped.length, hidden };
}

/** Many texts only talk about one, and then there is nothing behind its first line. */
const CALLED_KEY = 'private key';
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\w\s+/=:,-]{100}/;

/** A file on its way to a page. A secret in it would end up on a site that it is not for. */
export function mayGoIn({ name, data }: ForPage, secrets: ToHide[]): void {
  const letters = atob(data);
  const isKey = ([label, pattern]: [string, RegExp]) =>
    label === CALLED_KEY ? PRIVATE_KEY.test(letters) : letters.search(pattern) >= 0;
  const held = [...heldIn(letters, secrets), ...shapes.filter(isKey).map(([label]) => label)];
  if (held.length === 0) return;
  throw new MatchaError(
    'NOT_ALLOWED',
    `${name} has a secret in it (${held.join(', ')}), so Matcha does not give it to a page. Take it out first. Or if it belongs there, a person can do this.`,
    { next: 'help ask' },
  );
}
