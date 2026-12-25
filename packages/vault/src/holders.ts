import { createHmac, randomBytes, type ScryptOptions, scrypt } from 'node:crypto';
import type { KeyHolder } from '@matcha/core';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** What one guess at a password costs: about a quarter of a second, and 128 MB. */
const COST: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

/** 160 random bits that a person can write down. */
export function newCode(): string {
  const letters = Array.from(randomBytes(32), (byte) => LETTERS[byte % 32]).join('');
  return letters.replaceAll(/.{4}(?=.)/g, '$&-');
}

/** Is this one of those, however someone typed it? */
export const isCode = (text: string): boolean => /^[A-Z2-7]{32}$/.test(plain(text));

/** Whoever has a code: a paper, or a file on this machine. */
export const codeHolder = (name: string, code: string): KeyHolder => ({
  name,
  key: async () => ({ key: Buffer.from(plain(code)) }),
});

/**
 * Someone who knows a password. People pick ones that can be guessed, so it takes the secret key
 * as well: 160 random bits that are never kept with the database.
 */
export const passwordHolder = (name: string, password: string, secretKey: string): KeyHolder => ({
  name,
  async key(_vault, hint = randomBytes(16).toString('base64')) {
    const slow = await new Promise<Buffer>((resolve, reject) => {
      const salt = Buffer.from(hint, 'base64');
      scrypt(password.normalize('NFKC'), salt, 32, COST, (error, made) =>
        error ? reject(error) : resolve(made),
      );
    });
    return { key: createHmac('sha256', plain(secretKey)).update(slow).digest(), hint };
  },
});

/** However someone typed it: small letters, spaces, no dashes. */
const plain = (code: string) => code.replaceAll(/[\s-]/g, '').toUpperCase();
