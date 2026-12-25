import { describe, expect, it } from 'vitest';
import { hide, type Runner, sealed } from '../src/index.ts';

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

  it('leaves ordinary text alone', () => {
    const text = 'The task-list for skiing: see https://example.com/a?b=c';
    expect(hide(text, secrets)).toEqual({ value: text, names: [] });
  });
});

describe('sealed', () => {
  const failing = { tabs: () => Promise.reject(new Error(`boom ${value}`)) } as unknown as Runner;

  it('hides secrets in errors', async () => {
    const runner = sealed(failing, async () => [
      { ...secrets[0], kind: 'login', sites: [], name: 'bank', value },
    ]);
    await expect(runner.tabs()).rejects.toThrow('boom [secret: bank]');
  });

  it('says nothing when it cannot read the vault', async () => {
    const page = { tabs: async () => [{ tab: 't1', url: value, title: '' }] } as unknown as Runner;
    const noVault = () => Promise.reject(new Error(`vault broke on ${value}`));
    for (const runner of [sealed(failing, noVault), sealed(page, noVault)]) {
      await expect(runner.tabs()).rejects.toThrow('The vault could not be read.');
    }
  });
});
