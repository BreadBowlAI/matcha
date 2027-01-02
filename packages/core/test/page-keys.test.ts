import { describe, expect, it } from 'vitest';
import { newKeysInPage } from '../src/index.ts';

const key = 'kX7pQ2mN9rT4vW8zB3cD';
const keysIn = (html: string) => newKeysInPage(html).keys.map(({ value }) => value);

describe('new keys in a page that nobody opened', () => {
  it.each([
    [`<h1>API keys</h1><input readonly value="${key}">`, [key]],
    [`<label>Secret <input id="x" value='${key}'></label>`, [key]],
    [`<input name="access_token" value=${key}>`, [key]],
    [`<input type="hidden" name="csrf_token" value="${key}">`, [key]],
    [`<meta name="csrf-token" content="${key}">`, [key]],
    [`<div data-api-key="${key}">Map</div>`, [key]],
    [`<p>Your <b>token</b>: <code>${key}</code></p>`, [key]],
    [`<textarea name="private_key">${key}</textarea>`, [key]],
    [
      `<table><tr><th>Name</th><th>Token</th></tr><tr><td>Mine</td><td>${key}</td></tr></table>`,
      [key],
    ],
    [`<h1>Tokens</h1><p>a < b <!-- <h1>Teas</h1> --> ${key}</p>`, [key]],
    // It is there in another way, and it is the same one.
    [`<p>Token: kX7pQ2mN9rT4vW8zB3cD&#x3D;&#61;</p>`, [`${key}==`]],
    // Nothing calls these a secret.
    [`<h1>Teas</h1><input name="tea" value="${key}"><p>${key}</p>`, []],
    [`<h1>API keys</h1><tr data-id="${key}" data-key-id="${key}"><td>Mine</td></tr>`, []],
    [`<h1>API keys</h1><input type="checkbox" name="picked" value="${key}">`, []],
    [`<h1>API keys</h1><a href="/keys/${key}">${key}</a>`, []],
    [`<h1>API keys</h1><script>const a = "${key}"</script><style>.${key} {}</style>`, []],
    [`<h1>API keys</h1><p class="${key}">None</p>`, []],
  ])('finds what the page calls one: %s', (html, keys) => {
    expect(keysIn(html)).toEqual(keys);
  });

  it('knows what is in a field for a password', () => {
    const page = `<input type=password value="kettle&amp;cup"><input type="Password" value=""><input value="tea">`;
    expect(newKeysInPage(page)).toEqual({ keys: [], passwords: ['kettle&cup'] });
  });

  it('is done soon, whatever the page is', () => {
    const long = 200_000;
    const bad = [
      '<!--',
      '<a "',
      "<a '",
      '<a b=',
      '<',
      '</',
      '<script>',
      '<h1>',
      '<table>',
      '<a b',
      '&#',
      '<a b="',
      ' ',
    ];
    const from = Date.now();
    for (const one of bad) {
      for (const last of ['', '>', '">', `<h1>Token</h1>${key}`]) {
        newKeysInPage(one.repeat(long / one.length) + last);
      }
    }
    newKeysInPage(`<img src="data:${'a'.repeat(20 * long)}"><p>Token: ${key}`);
    expect(Date.now() - from).toBeLessThan(20_000);
  });

  it.each([
    ['a tag', (long: string) => `<i data-x=${long}>`],
    ['many attributes', (long: string) => `<i ${long.replaceAll('xx', 'x ')}>`],
    ['a tag without an end', (long: string) => `<p>Token: ${key}</p><i ${long}`],
    ['a word', (long: string) => `<p>${long}</p>`],
  ])('reads %s of millions of letters', (_, pageWith) => {
    const page = pageWith('x'.repeat(10_000_000));
    expect(keysIn(`<p>Token: ${key}</p>${page}`)).toContain(key);
  });
});
