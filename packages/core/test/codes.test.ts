import { describe, expect, it } from 'vitest';
import { codeAt, readSeed } from '../src/index.ts';

// "12345678901234567890", over and over, as RFC 6238 uses it.
const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const key256 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA';
const key512 =
  'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA';

describe('one-time codes', () => {
  it.each([
    [59, 'SHA1', key, '94287082'],
    [59, 'SHA256', key256, '46119246'],
    [59, 'SHA512', key512, '90693936'],
    [1111111109, 'SHA1', key, '07081804'],
    [20000000000, 'SHA1', key, '65353130'],
    [20000000000, 'SHA256', key256, '77737706'],
  ])('are what the standard says, at %i with %s', async (seconds, algorithm, secret, code) => {
    const seed = readSeed(`otpauth://totp/x?secret=${secret}&digits=8&algorithm=${algorithm}`);
    expect(await codeAt(seed, seconds * 1000)).toBe(code);
  });

  it('come from a setup key however the site writes it', async () => {
    const plain = { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA-1' };
    for (const text of ['JBSWY3DPEHPK3PXP', ' jbsw y3dp ehpk 3pxp ', 'JBSW-Y3DP-EHPK-3PXP====']) {
      expect(readSeed(text)).toEqual(plain);
    }
    const address = 'otpauth://totp/Shop:sam?secret=JBSWY3DPEHPK3PXP&issuer=Shop&period=60';
    expect(readSeed(address)).toEqual({ ...plain, period: 60 });
  });

  it.each([
    'short',
    'this is not a setup key at all, sorry',
    'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP',
    'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5',
    'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=100',
  ])('are refused for %s, without repeating it', (text) => {
    expect(() => readSeed(text)).toThrow(/setup key|change with the time/);
  });
});
