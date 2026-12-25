import { describe, expect, it } from 'vitest';
import { isSharedSuffix, sameSite, siteCovers } from '../src/index.ts';

describe('sites', () => {
  it('treats subdomains as one site, but not strangers on a shared host', () => {
    expect(sameSite('mail.google.com', 'docs.google.com')).toBe(true);
    expect(sameSite('alice.github.io', 'bob.github.io')).toBe(false);
    expect(sameSite('127.0.0.1:1000', '127.0.0.1:2000')).toBe(false);
  });

  it.each([
    ['https://github.com/login', true],
    ['https://gist.github.com/', true],
    ['http://github.com/login', false],
    ['https://github.com.evil.test/', false],
    ['https://notgithub.com/', false],
    ['https://github.com@evil.test/', false],
    ['not an address', false],
  ])('github.com covers %s: %s', (address, expected) => {
    expect(siteCovers('github.com', address)).toBe(expected);
  });

  it('knows names that strangers share', () => {
    expect(isSharedSuffix('com')).toBe(true);
    expect(isSharedSuffix('github.io')).toBe(true);
    expect(isSharedSuffix('github.com')).toBe(false);
  });
});
