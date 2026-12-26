import type { FromPage } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';
import { mayGoIn, safeFile } from '../src/files.ts';

const value = 'p&ss "w0rd"/<1>+é';
const secrets = [{ name: 'bank', value }];

const file = (body: Buffer | string, name = 'a.txt'): FromPage => {
  const bytes = Buffer.from(body as string);
  return { name, data: bytes.toString('base64'), size: bytes.length, hidden: [] };
};
const open = (one: ReturnType<typeof safeFile>) =>
  'data' in one ? Buffer.from(one.data, 'base64') : one.problem;
const wide = (text: string) => Buffer.from(`\ufeff${text}`, 'utf16le');

describe('a file on its way out', () => {
  it('stays the way it is when there is nothing to hide', () => {
    for (const body of ['', 'name,sold\nTé,12\n', Buffer.from([0, 255, 1]), wide('Té')]) {
      const plain = file(body);
      expect(safeFile(plain, secrets)).toBe(plain);
    }
  });

  it('has names where the secrets were, when it is text', () => {
    const safe = safeFile(file(`{"key": ${JSON.stringify(value)}, "tea": "é"}`), secrets);
    expect(open(safe).toString()).toBe('{"key": "[secret: bank]", "tea": "é"}');
    expect(safe).toMatchObject({ size: 38, hidden: ['bank'] });
    // The way that Excel writes text. It comes back in the more usual one.
    const excel = safeFile(file(wide(`key\t${value}`)), secrets);
    expect(open(excel).toString()).toBe('\ufeffkey\t[secret: bank]');
    const token = safeFile(
      file('page\nhttps://a.test/?access_token=kX7pQ2mN9rT4vW8zB3cD\n'),
      secrets,
    );
    expect(open(token).toString()).not.toContain('kX7');
    expect(token).toMatchObject({ hidden: ['something called a token or password'] });
  });

  it.each([
    ['as it is', Buffer.from(value)],
    ['the way Windows writes', Buffer.from(value, 'utf16le')],
    ['in base64', Buffer.from(Buffer.from(value).toString('base64'))],
  ])('does not leave when it is not text and has one in it, %s', (_, inside) => {
    const packed = Buffer.concat([Buffer.from([0, 255, 254]), inside, Buffer.from([0, 7])]);
    const { name, problem } = safeFile(file(packed, 'a.zip'), secrets) as { [is: string]: string };
    expect(name).toBe('a.zip');
    expect(problem).toContain('a.zip has a secret in it (bank)');
  });

  it('is looked through quickly, also when it is as big as they get', () => {
    const line = `${'A line of a long list, with some words in it.'.repeat(4)}\n`;
    const big = file(line.repeat(Math.ceil(20_000_000 / line.length)));
    const from = Date.now();
    expect(safeFile(big, secrets)).toBe(big);
    expect(Date.now() - from).toBeLessThan(10_000);
  });
});

describe('a file on its way in', () => {
  it('may be anything, but not with a secret in it', () => {
    expect(() => mayGoIn(file('hello'), secrets)).not.toThrow();
    expect(() => mayGoIn(file('-----BEGIN PRIVATE KEY----- goes here'), secrets)).not.toThrow();
    const key = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIEowIBAAKCAQEA'.repeat(20)}\n`;
    expect(() => mayGoIn(file(key, 'id_rsa'), secrets)).toThrow(
      'id_rsa has a secret in it (private',
    );
    expect(() => mayGoIn(file(`KEY=${value}`, '.env'), secrets)).toThrow('.env has a secret in');
    // Also one that nobody told Matcha about.
    const env = file(`A=1\nTOKEN=ghp_${'aB3d'.repeat(10)}\n`, '.env');
    expect(() => mayGoIn(env, [])).toThrow('.env has a secret in it (GitHub token)');
  });
});
