import { MatchaError } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';
import {
  hide,
  hideRandom,
  hideTokens,
  namesIn,
  putIn,
  type Runner,
  sealed,
  toHideOf,
} from '../src/index.ts';

const value = 'p&ss "w0rd"/<1>+é';
const secrets = [{ name: 'bank', value }];

describe('hide', () => {
  it.each([
    ['plain', value],
    ['in JSON', JSON.stringify({ value })],
    ['in JSON in JSON', JSON.stringify(JSON.stringify({ value }))],
    ['in an address', `https://a.test/?p=${encodeURIComponent(value)}`],
    [
      'in a form',
      new URLSearchParams({ p: value.replace(' ', '%20') }).get('p')?.replace('%20', ' '),
    ],
    ['in HTML', '<b>p&amp;ss &quot;w0rd&quot;/&lt;1&gt;+é</b>'],
    ['in base64', Buffer.from(value).toString('base64')],
    ['in base64url', Buffer.from(value).toString('base64url')],
  ])('finds a secret %s', (_, text) => {
    const result = hide(text, secrets);
    expect(result.value).toContain('[secret: bank]');
    expect(result.names).toEqual(['bank']);
  });

  it('walks through nested data, including names of fields', () => {
    expect(hide({ a: [{ [value]: value }], n: 1, x: null }, secrets).value).toEqual({
      a: [{ '[secret: bank]': '[secret: bank]' }],
      n: 1,
      x: null,
    });
  });

  it('hides the longer secret first when one contains the other', () => {
    const both = [
      { name: 'short', value: 'secret' },
      { name: 'long', value: 'secret-and-more' },
    ];
    expect(hide('secret-and-more, secret', both).value).toBe('[secret: long], [secret: short]');
  });

  it('spots well-known key shapes that nobody told it about', () => {
    const result = hide(`id AKIA${'A'.repeat(16)} token ghp_${'b'.repeat(36)}`, []);
    expect(result.value).toBe(
      'id [hidden: looks like a AWS key id] token [hidden: looks like a GitHub token]',
    );
  });

  it('keeps the first name when a secret is known twice', () => {
    const twice = [...secrets, { name: 'typed password', value }];
    expect(hide(value, twice).names).toEqual(['bank']);
  });

  it('finds a setup key for codes however the page writes it', () => {
    const code = { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA-1' } as const;
    const list = toHideOf({ name: 'bank', kind: 'login', sites: [], code });
    for (const text of ['JBSWY3DPEHPK3PXP', 'jbsw y3dp ehpk 3pxp', 'JBSW-Y3DP-EHPK-3PXP']) {
      expect(hide(`Key: ${text}.`, list).value, text).toBe('Key: [secret: bank].');
      // Also before anyone has saved it.
      expect(hideRandom(`Key: ${text}.`), text).toMatch(/^Key: \[hidden: \d+ letters\]\.$/);
    }
    expect(hide('<a href="otpauth://totp/x?secret=ABC">', []).value).toBe(
      '<a href="[hidden: looks like a one-time code setup]">',
    );
  });

  it('writes secrets the way they are put back in', () => {
    const { value: hidden } = hide(`Bearer ${value}`, secrets);
    expect(namesIn(hidden)).toEqual(['bank']);
    expect(putIn(hidden, () => value)).toBe(`Bearer ${value}`);
    expect(namesIn('[secret: cookie session] [secret: ]')).toEqual([]);
  });

  it('leaves ordinary text alone', () => {
    const text = 'The task-list for skiing: see https://example.com/a?b=c';
    expect(hide(text, secrets)).toEqual({ value: text, names: [] });
  });
});

describe('secrets nobody told us about', () => {
  it('hides what is called a token, in data and in addresses', () => {
    expect(hideTokens('{"access_token": "abc12345678", "name": "Jane"}')).toBe(
      '{"access_token": "[hidden: 11 letters]", "name": "Jane"}',
    );
    expect(hideTokens('https://a.test/?page=2&api_key=abc12345678&x=1')).toBe(
      'https://a.test/?page=2&api_key=[hidden: 11 letters]&x=1',
    );
    const paging = '{"next_page_token": "CAUQAA12345", "nextPageToken": "CAUQAA12345"}';
    expect(hideTokens(paging)).toBe(paging);
    expect(hideTokens('{"tokens": 12, "session": "short"}')).toBe(
      '{"tokens": 12, "session": "short"}',
    );
  });

  it('hides random-looking text, but not words', () => {
    expect(hideRandom('Key: kX7pQ2mN9rT4vW8zB3cD (copy it now)')).toBe(
      'Key: [hidden: 20 letters] (copy it now)',
    );
    expect(hideRandom('internationalization 2026-12-25')).toBe('internationalization 2026-12-25');
  });
});

describe('sealed', () => {
  const failing = { tabs: () => Promise.reject(new Error(`boom ${value}`)) } as unknown as Runner;

  it('hides secrets in errors', async () => {
    const runner = sealed(failing, async () => secrets);
    await expect(runner.tabs()).rejects.toThrow('boom [secret: bank]');
    const next = `go t1 https://a.test/?q=${encodeURIComponent(value)}`;
    const stuck = async () => {
      throw new MatchaError('NOT_FOUND', 'Gone.', { next });
    };
    const other = sealed({ tabs: stuck } as unknown as Runner, async () => secrets);
    await expect(other.tabs()).rejects.toMatchObject({
      next: 'go t1 https://a.test/?q=[secret: bank]',
    });
  });

  it('says nothing when it cannot read the vault', async () => {
    const page = { tabs: async () => [{ tab: 't1', url: value, title: '' }] } as unknown as Runner;
    const noVault = () => Promise.reject(new Error(`vault broke on ${value}`));
    for (const runner of [sealed(failing, noVault), sealed(page, noVault)]) {
      await expect(runner.tabs()).rejects.toThrow('The vault could not be read.');
    }
    // Except that it is locked, so the agent knows what to ask.
    const locked = () => Promise.reject(new MatchaError('LOCKED', 'Ask first.'));
    await expect(sealed(page, locked).tabs()).rejects.toMatchObject({ code: 'LOCKED' });
  });
});
