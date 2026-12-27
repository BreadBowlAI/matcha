import { MatchaError } from '@matcha/protocol';
import type { CodeSeed } from './ports.ts';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Reads the "setup key" a site shows for an authenticator app, or the address in its QR code. */
export function readSeed(text: string): CodeSeed {
  const address = URL.parse(text.trim());
  const isAddress = address?.protocol === 'otpauth:';
  if (isAddress && !/^otpauth:\/\/totp\b/i.test(text.trim())) {
    throw new MatchaError('NOT_SUPPORTED', 'Only codes that change with the time work here.');
  }
  const more = isAddress ? address.searchParams : new URLSearchParams();
  const secret = (isAddress ? (more.get('secret') ?? '') : text)
    .replaceAll(/[\s-]/g, '')
    .replace(/=+$/, '')
    .toUpperCase();
  const digits = Number(more.get('digits') ?? 6);
  const period = Number(more.get('period') ?? 30);
  const algorithm = (more.get('algorithm') ?? 'SHA1').toUpperCase().replace(/^SHA-?/, 'SHA-');
  const known = algorithm === 'SHA-1' || algorithm === 'SHA-256' || algorithm === 'SHA-512';
  if (!/^[A-Z2-7]{16,}$/.test(secret)) {
    throw new MatchaError(
      'BAD_INPUT',
      'That is not a setup key. It is 16 or more letters, and digits from 2 to 7.',
    );
  }
  if (!known || ![6, 7, 8].includes(digits) || !(period >= 10 && period <= 300)) {
    throw new MatchaError('NOT_SUPPORTED', 'That kind of setup key does not work here.');
  }
  return { secret, digits, period, algorithm };
}

/** The address that a QR code for an authenticator app holds. */
export function writeSeed(
  { secret, algorithm, digits, period }: CodeSeed,
  site: string,
  user: string,
) {
  const who = [site, user].filter(Boolean).map(encodeURIComponent).join(':');
  const how = `algorithm=${algorithm.replace('-', '')}&digits=${digits}&period=${period}`;
  return `otpauth://totp/${who}?secret=${secret}&issuer=${encodeURIComponent(site)}&${how}`;
}

/** Which code it is. Sites take each one only once. */
export const turnAt = ({ period }: CodeSeed, ms: number) => Math.floor(ms / 1000 / period);

/** The code an authenticator app would show at this moment (RFC 6238). */
export async function codeAt(seed: CodeSeed, ms: number): Promise<string> {
  const hash = { name: 'HMAC', hash: seed.algorithm };
  const key = await crypto.subtle.importKey('raw', bytesOf(seed.secret), hash, false, ['sign']);
  const turn = new DataView(new ArrayBuffer(8));
  turn.setBigUint64(0, BigInt(turnAt(seed, ms)));
  const made = new DataView(await crypto.subtle.sign('HMAC', key, turn.buffer));
  const at = made.getUint8(made.byteLength - 1) & 15;
  const number = (made.getUint32(at) & 0x7fffffff) % 10 ** seed.digits;
  return String(number).padStart(seed.digits, '0');
}

function bytesOf(base32: string): Uint8Array<ArrayBuffer> {
  const bits = [...base32]
    .map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, '0'))
    .join('');
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => Number.parseInt(byte, 2));
}
