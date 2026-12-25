import { describe, expect, it } from 'vitest';
import { addressFor, checkInputs, parseSheet, readResult, type Way } from '../src/index.ts';

const sheet = parseSheet(`
version: 1
site: shop.example.com
signed_out: { url_includes: /login }
shortcuts:
  search:
    about: Find things
    kind: read
    inputs: { q: { about: Words } }
    ways:
      - via: request
        get: /api/search?q={q}
        read: { from: json, rows: data.items, fields: { name: title, link: url, id: meta.id } }
      - via: page
        open: /search?q={q}
        read:
          from: html
          rows: .item
          empty: .none
          fields: { name: .name, link: a@href, id: '@data-id' }
`);
const [request, page] = (sheet.shortcuts.search?.ways ?? []) as [Way, Way];
const url = 'https://shop.example.com/search';
const json = (body: unknown, more = {}) =>
  readResult(sheet, request.read, { status: 200, url, body: JSON.stringify(body), ...more });
const html = (body: string) => readResult(sheet, page.read, { status: 200, url, body });

describe('addresses', () => {
  it('escapes inputs, so they cannot change where the request goes', () => {
    expect(addressFor(sheet, request, { q: 'a&b=c/../@evil.test' })).toBe(
      'https://shop.example.com/api/search?q=a%26b%3Dc%2F..%2F%40evil.test',
    );
  });

  it.each(['//evil.test/x', 'https://evil.test/', '/\\\\evil.test'])('refuses %s', (get) => {
    const text = JSON.stringify({
      version: 1,
      site: 'example.com',
      shortcuts: {
        x: {
          about: 'x',
          kind: 'read',
          ways: [{ via: 'request', get, read: { from: 'json', rows: '.', fields: { a: 'a' } } }],
        },
      },
    });
    expect(() => parseSheet(text)).toThrow(/own site/);
  });

  it('refuses a placeholder that has no input', () => {
    const text = `
version: 1
site: example.com
shortcuts:
  x:
    about: x
    kind: read
    ways: [{ via: page, open: '/{oops}', read: { from: html, rows: a, fields: { a: b } } }]`;
    expect(() => parseSheet(text)).toThrow(/\{oops\}/);
  });

  it('refuses ways that would give different fields', () => {
    const text = `
version: 1
site: example.com
shortcuts:
  x:
    about: x
    kind: read
    ways:
      - { via: page, open: /a, read: { from: html, rows: a, fields: { name: b } } }
      - { via: page, open: /b, read: { from: html, rows: a, fields: { title: b } } }`;
    expect(() => parseSheet(text)).toThrow(/same fields/);
  });

  it('refuses missing and unknown inputs', () => {
    const { search } = sheet.shortcuts;
    if (!search) throw new Error('no shortcut');
    expect(() => checkInputs(search, {})).toThrow(/Missing input: q/);
    expect(() => checkInputs(search, { q: 'x', z: 'y' })).toThrow(/Unknown input: z/);
  });
});

describe('steps', () => {
  const withStep = (step: string) =>
    parseSheet(`
version: 1
site: shop.example.com
shortcuts:
  list:
    about: List
    kind: read
    inputs: { kind: { about: What kind } }
    ways: [{ via: page, open: /, steps: [${step}], read: { from: html, rows: a, fields: { a: . } } }]
`);

  it('take inputs in text, but never in a selector', () => {
    for (const step of ['{ click_text: "{kind}" }', '{ type: "{kind}", into: input }'])
      withStep(step);
    for (const step of ['{ click: "a.{kind}" }', '{ tap: a }']) {
      expect(() => withStep(step), step).toThrow(/click_text/);
    }
    expect(() => withStep('{ press: Control+V }')).toThrow(/Use one character/);
    expect(() => withStep('{ click_text: "{other}" }')).toThrow(/no such input/);
  });

  it('says so when a file name was given in place of a sheet', () => {
    expect(() => parseSheet('/home/me/sheet.yaml')).toThrow(/plain text, not a sheet/);
  });
});

describe('reading', () => {
  it('gives the same shape from data and from a page', () => {
    expect(json({ data: { items: [{ title: 'Cup', url: '/c', meta: { id: 7 } }] } })).toMatchObject(
      {
        ok: true,
        rows: [{ name: 'Cup', link: '/c', id: 7 }],
      },
    );
    expect(
      html('<div class="item" data-id="7"><b class="name"> Big\n cup </b><a href="/c">x</a></div>'),
    ).toMatchObject({
      ok: true,
      rows: [{ name: 'Big cup', link: 'https://shop.example.com/c', id: '7' }],
    });
  });

  it('knows "nothing found" from "the site changed"', () => {
    expect(html('<p class="none">No results</p>')).toMatchObject({ ok: true, rows: [] });
    expect(html('<p>New design!</p>')).toMatchObject({ ok: false, reason: 'broken' });
    expect(json({ data: { items: [] } })).toMatchObject({ ok: true, rows: [] });
    expect(json({ other: [] })).toMatchObject({ ok: false, reason: 'broken' });
  });

  it('notices a field that is never there', () => {
    expect(json({ data: { items: [{ title: 'Cup', url: '/c' }] } })).toMatchObject({
      ok: false,
      problem: 'Never found: id.',
    });
  });

  it('is not fooled by 200 OK on a login page, or by another site', () => {
    const login = { url: 'https://shop.example.com/login?next=/search' };
    expect(json({ data: { items: [] } }, login)).toMatchObject({ reason: 'signed_out' });
    expect(json({ data: { items: [] } }, { url: 'https://evil.test/' })).toMatchObject({
      reason: 'broken',
    });
    expect(json({}, { status: 500 })).toMatchObject({
      problem: 'The site answered 500 for https://shop.example.com/search',
    });
  });
});
