import { describe, expect, it } from 'vitest';
import {
  checkSite,
  checkSites,
  finishAddress,
  isSharedSuffix,
  sameSite,
  siteCovers,
} from '../src/index.ts';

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

  it('is not fooled by a dot at the end, which is the same name', () => {
    expect(checkSites(['github.com.', 'https://shop.test.:8443/in'])).toEqual([
      ...['github.com', 'shop.test:8443'],
    ]);
    for (const shared of ['com.', 'github.io.', '.', 'https://com./']) {
      expect(() => checkSites([shared]), shared).toThrow(
        /shared by strangers|only the end|not a host/,
      );
    }
  });
});

it('takes the name of a place that strangers share, when it is for no secret', () => {
  expect(
    ['httpbin.org', 'github.io', 'localhost:3000', 'GitHub.com'].map((one) =>
      checkSite(one.toLowerCase()),
    ),
  ).toEqual(['httpbin.org', 'github.io', 'localhost:3000', 'github.com']);
  for (const ending of ['com', 'co.uk']) expect(() => checkSite(ending)).toThrow(/only the end/);
});

it('finishes an address the way a browser would', () => {
  const page = 'https://shop.test/tea/green';
  for (const [typed, full] of [
    ['example.com', 'https://example.com'],
    ['example.com:8080/a?b#c', 'https://example.com:8080/a?b#c'],
    ['localhost:3000/a', 'http://localhost:3000/a'],
    ['http://example.com', 'http://example.com'],
    ['javascript:alert(1)', 'javascript:alert(1)'],
    ['/cups?size=2', 'https://shop.test/cups?size=2'],
  ] as const) {
    expect(finishAddress(typed, page)).toBe(full);
  }
  expect(finishAddress('/cups')).toBe('/cups');
});
