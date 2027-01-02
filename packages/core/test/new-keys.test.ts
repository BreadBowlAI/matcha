import { describe, expect, it } from 'vitest';
import {
  checkNamed,
  hide,
  hideRandom,
  hideTokens,
  keysOn,
  newKeysIn,
  newKeysInData,
} from '../src/index.ts';

const key = 'kX7pQ2mN9rT4vW8zB3cD';
const other = 'tX4qM9kF3pZ6sC1vN8rG';
const github = `ghp_${'b1'.repeat(18)}`;
const uuid = '6f1c2b4e-9a3d-4e5f-8b7a-1c2d3e4f5a6b';
const valuesIn = (text: string) => newKeysIn(text).map(({ value }) => value);

describe('new keys in a text', () => {
  it.each([
    [key, [key]],
    [`Your key: ${key}. Copy it now!`, [key]],
    [`Key:${key}`, [key]],
    [`(${key}), and more`, [key]],
    [`${key} or ${other}`, [key, other]],
    [`export SHOP_KEY=${key} SHOP_HOST=localhost`, [key]],
    [`curl https://api.example.com/v1/me -H "Authorization: Bearer ${key}"`, [key]],
    [`postgres://sam:${key}@db.example.com:5432/shop`, [key]],
    ['wJalrXUtnFEMI/K7MDENG+bPxRfiCYzzKEY1234/', ['wJalrXUtnFEMI/K7MDENG+bPxRfiCYzzKEY1234/']],
    // What is at the end of a sentence belongs to a key that stands alone.
    [`${key}.`, [`${key}.`]],
    ['dGVzdDEyMzQ1Njc4OTA9MQ==', ['dGVzdDEyMzQ1Njc4OTA9MQ==']],
    ['123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5', ['123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5']],
    ['Or type this code jbsw y3dp ehpk 3pxp into your app', ['jbsw y3dp ehpk 3pxp']],
    ['JBSW Y3DP EHPK 3PXP JB', ['JBSW Y3DP EHPK 3PXP JB']],
    ['with this code from your team', []],
    // The way that some sites show a password for an app.
    ['wqzk ehtp anod uvce', ['wqzk ehtp anod uvce']],
    [`Made 2026-12-26T10:11:12.123Z by Internationalization Team`, []],
  ])('finds all of it in %j', (text, keys) => {
    expect(valuesIn(text)).toEqual(keys);
    // What is hidden for looking random is never more than what has a number.
    const { value } = hide(
      text,
      keys.map((one) => ({ name: 'h1', value: one })),
    );
    expect(hideRandom(value)).toBe(value);
  });

  it('comes to an end when someone has typed only one letter of a password', () => {
    for (const value of ['c', 'X', '\u00e9', 'ab', '>']) {
      const typed = [{ name: 'typed password', value }];
      expect(newKeysIn(`Code: ${key}`, '', typed).map((one) => one.value)).toEqual([key]);
      expect(hide(`Code: ${key}`, typed).value).toContain('Code: ');
    }
  });

  it('never takes a part of a known secret for a new one', () => {
    const password = `${key}"K^cb,_39v`;
    const known = [
      { name: 'shop', value: password },
      { name: 'client', value: other },
      { name: 'word', value: 'secret' },
    ];
    const newIn = (text: string) => newKeysIn(text, '', known).map(({ value }) => value);
    expect(newIn(password)).toEqual([]);
    expect(newIn(`It is x.${password}, and ${other}`)).toEqual([]);
    expect(newIn(`Bearer:${other}`)).toEqual([]);
    // By itself it is one. And one that begins with something known is new as a whole.
    expect(newIn(`${password} or ${key}`)).toEqual([key]);
    expect(newIn(`Token: ${other}.${key}`)).toEqual([`${other}.${key}`]);
    expect(newIn(`shop_secret_${key}`)).toEqual([`shop_secret_${key}`]);
    const inData = (data: unknown) =>
      newKeysInData(JSON.stringify(data), known).map(({ value }) => value);
    expect(inData({ token: `${other}.${key}` })).toEqual([`${other}.${key}`]);
    expect(inData({ token: other, password, authorization: `Bearer ${other}` })).toEqual([]);
  });

  it('is sure of those with a known shape, and of those that the words beside it call one', () => {
    expect(newKeysIn(`${github} and ${other}`)).toEqual([
      { value: github, what: 'looks like a GitHub token', isSure: true },
      { value: other, what: '20 letters', isSure: false },
    ]);
    const id = `AKIA${'A'.repeat(16)}`;
    expect(newKeysIn(id)).toMatchObject([{ what: 'looks like an AWS key id', isSure: true }]);
    const isSure = (text: string, around?: string) =>
      newKeysIn(text, around).map((found) => found.isSure);
    expect(isSure(`Your new key: ${key}`)).toEqual([true]);
    expect(isSure(`shopApiKey=${key}`)).toEqual([true]);
    expect(isSure(`${key} is your password`)).toEqual([true]);
    expect(isSure(key, 'API tokens')).toEqual([true]);
    expect(isSure('abed ehup anod uvce', 'Your app password')).toEqual([true]);
    expect(isSure('best deal ever made')).toEqual([]);
    expect(isSure(`Order ${key} for monkeys`)).toEqual([false]);
    expect(isSure(`Request ${uuid}`)).toEqual([false]);
    // A page does not say where its lines end, and without that it is no use to anyone.
    expect(newKeysIn(`-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----`)).toEqual([]);
  });

  it('leaves alone what people write', () => {
    for (const text of [
      '@scope/react17-internationalization',
      'matcha-0.2.1-linux-arm64v8.tar.gz',
      'getByPlaceholderText(anInternalServerError)',
      'Socks5ProxyAgent: Agent#closeClientIfUnused, Http2ServerRequest.respondWithFile',
      '2026-12-26T10:11:12.123Z',
      'https://a.test/blog/2026/how-we-made-everything-faster',
      `Order -> https://a.test/orders/${key}`,
      `/baseURI: https://a.test/?from=https%3A%2F%2Fa.test%2F${key}`,
      // How libraries write down a book, in many pages of an encyclopedia.
      'ctx_ver=Z39.88-2004&rft_val_fmt=info%3Aofi%2Ffmt%3Akev%3Amtx%3Abook&rft.genre=book&rft.btitle=Sketch+of+the+Engine&rft_id=http%3A%2F%2Fwww.example.org%2Fbabbage%2Fsketch.html',
      `ctx_ver=Z39.88-2004&rft.genre=book&rft_id=http%3A%2F%2Fwww.example.org%2Fbabbage%2F${key}`,
      '++++++++++++++++++++++++++++',
      '4242 4242 4242 4242',
    ]) {
      expect(valuesIn(text), text).toEqual([]);
      expect(hideRandom(text), text).toBe(text);
    }
  });

  it('still finds one in what a form sends', () => {
    expect(valuesIn(`name=Jane+Doe&city=Paris&key=${key}&more=yes`)).toEqual([key]);
    expect(valuesIn(`a=1&next=x%2Fy&to=${key}%2F${key}`)).toEqual([`${key}%2F${key}`]);
  });

  it('knows those that data calls one, and keeps them apart', () => {
    const data = JSON.stringify({ access_token: 'an-ordinary/word', id: key, github });
    expect(newKeysInData(data)).toEqual([
      { value: github, what: 'looks like a GitHub token', isSure: true },
      { value: 'an-ordinary/word', what: '16 letters', isSure: true, isCalled: true },
    ]);
    // Many things are a "key", and then it has to look like one too.
    const keys = JSON.stringify({ key: 'an-ordinary/word', license_key: key });
    expect(newKeysInData(keys)).toEqual([{ value: key, what: '20 letters', isSure: true }]);
    const written = '{"token":"an-ordinary\\/word"}';
    expect(newKeysInData(written)).toMatchObject([{ value: 'an-ordinary/word' }]);
  });
});

describe('new keys on a page', () => {
  const outline = `- generic [ref=e1]:
  - text: Main key
  - code [ref=e2]: ${key}
  - link "Docs" [ref=e3]:
    - /url: /docs/${other}?state=${other}
  - iframe [ref=e4]:
    - generic [active] [ref=f1e1]:
      - textbox "Key" [ref=f1e2]: ${github}
      - iframe [ref=f1e3]:
        - text: ${other}
  - text: ${key}
`;

  it('says which page each one is in', () => {
    expect(keysOn(outline).keys).toEqual([
      { value: key, what: '20 letters', isSure: true, frame: undefined },
      { value: github, what: 'looks like a GitHub token', isSure: true, frame: 'f1e2' },
      // Nothing in there says which one it is.
      { value: other, what: '20 letters', isSure: true, frame: '' },
      { value: key, what: '20 letters', isSure: expect.any(Boolean), frame: undefined },
    ]);
  });

  it('takes the words of a link to its own page for an id', () => {
    const link = `- link "${key}" [ref=e2]:\n  - /url: /orders/${key}\n- text: ${other}\n`;
    expect(keysOn(link)).toEqual({
      ids: [key],
      keys: [{ value: other, what: '20 letters', isSure: false, frame: undefined }],
    });
    const written = `- link "10.1/${key}" [ref=e2]:\n  - /url: https://doi.test/10.1%2F${key}\n`;
    expect(keysOn(written)).toEqual({ ids: [`10.1/${key}`], keys: [] });
  });

  it('looks at the top of a table for what is in it', () => {
    const table = (column: string) => `- table [ref=e1]:
  - rowgroup [ref=e2]:
    - row [ref=e3]:
      - columnheader "Name" [ref=e4]
      - columnheader "${column}" [ref=e5]
  - rowgroup [ref=e6]:
    - row [ref=e7]:
      - cell "${'A long name '.repeat(20)}" [ref=e8]
      - cell "${key}" [ref=e9]
`;
    expect(keysOn(table('Token')).keys).toMatchObject([{ value: key, isSure: true }]);
    expect(keysOn(table('Order')).keys).toMatchObject([{ value: key, isSure: false }]);
  });

  it('reads a page that is only data as data', () => {
    const data = JSON.stringify(JSON.stringify({ access_token: 'plain-words', id: key }));
    const page = `- generic [ref=e2]: ${data}\n`;
    expect(keysOn(page)).toEqual({
      keys: [{ value: 'plain-words', what: '11 letters', isSure: true, isCalled: true }],
      ids: [key],
    });
  });
});

describe('what stands in the place of a new key', () => {
  it('can be its number, and then nothing else touches that', () => {
    const shown = '[hidden h1: 20 letters]';
    const text = `{"api_key": "${key}"} https://a.test/?token=${key} ${other}`;
    const { value } = hide(text, [{ name: 'h1', value: key, shown }], (rest) => hideRandom(rest));
    const hidden = `{"api_key": "${shown}"} https://a.test/?token=${shown} [hidden: 20 letters]`;
    expect(value).toBe(hidden);
    expect(hideTokens(value)).toBe(hidden);
    expect(hideRandom(text, (one) => one)).toBe(text);
  });

  it('has to be saved before it can be used', () => {
    checkNamed('[secret: github]', '[hidden: 20 letters]', 'h1');
    expect(() => checkNamed('https://a.test', 'X-Key: [hidden h3: 20 letters]')).toThrow(
      expect.objectContaining({ code: 'BAD_INPUT', next: 'secret save h3 <name>' }),
    );
  });
});
