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
  without,
} from '../src/index.ts';

const value = 'p&ss "w0rd"/<1>+é';
const secrets = [{ name: 'bank', value }];
/** A text that keeps it busy takes minutes, and a slow computer needs seconds for the others. */
const TOO_LONG = 10_000;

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
    ['in what PHP sends', `{"v":"p&ss \\"w0rd\\"\\/<1>+\\u00e9"}`],
    ['in what .NET sends', '"p\\u0026ss \\u0022w0rd\\u0022/\\u003c1\\u003E\\u002B\\u00E9"'],
    ['in the address of a form that was sent', `?${new URLSearchParams({ p: value })}`],
    ['in an address in an address', `?to=${encodeURIComponent(encodeURIComponent(value))}`],
    ['in HTML with numbers', 'p&#38;ss &#x22;w0rd&#x22;&#x2F;&lt;1&gt;&#43;&#233;'],
    ['in HTML in an address', encodeURIComponent('p&amp;ss &quot;w0rd&quot;&#47;&lt;1&gt;+é')],
    ['with nicer quotes', 'p&ss “w0rd”/<1>+é'],
    ['in HTML with other names', 'p&amp;ss &quot;w0rd&quot;&sol;&lt;1&gt;&plus;&#233;'],
    ['in HTML without the ";"', 'p&ampss &quotw0rd&quot/&lt1&gt+&#233'],
    ['in JSON in an address', `?v=${encodeURIComponent(JSON.stringify({ value }))}`],
    ['in newer code', 'p\\u{26}ss \\u{22}w0rd\\u{22}\\u{2f}\\u{3c}1\\u{3E}\\u{2b}\\u{e9}'],
    ['in a style sheet', 'p\\26 ss \\22 w0rd\\22 \\2f \\3c 1\\3e \\2b \\e9 '],
    ['in a login with a user name', `Basic ${Buffer.from(`sam:${value}`).toString('base64')}`],
    ['in the middle of base64', Buffer.from(`ab${value}cd`).toString('base64')],
    ['in base64', Buffer.from(value).toString('base64')],
    ['in base64url', Buffer.from(value).toString('base64url')],
  ])('finds a secret %s', (_, text) => {
    const result = hide(text, secrets);
    expect(result.value).toContain('[secret: bank]');
    expect(result.names).toEqual(['bank']);
  });

  it('finds the passwords that Matcha makes in the address of a form', () => {
    const made = 'Tr0ub4dor!two-pass(x)';
    const url = `https://a.test/?${new URLSearchParams({ q: made })}`;
    expect(url).toContain('%21');
    expect(hide(url, [{ name: 'shop', value: made }]).value).toBe(
      'https://a.test/?q=[secret: shop]',
    );
  });

  it.each([
    ['one very long link', `/x?${'token'.repeat(300_000)}`],
    ['many names', '&token'.repeat(200_000)],
    ['many quotes', '"token'.repeat(200_000)],
    ['many halves of a login token', '-eyJaaaaaaaaaa'.repeat(80_000)],
    ['many backslashes', `token${'\\'.repeat(1_000_000)}`],
    ['many packed backslashes', `token${'%5C'.repeat(300_000)}`],
    ['many halves of a letter', 'token&#0'.repeat(100_000)],
    ['many groups of letters', 'abcd '.repeat(200_000)],
    ['many small words', `${'into '.repeat(200_000)}x2y3`],
  ])('is not kept busy by %s', (_, text) => {
    const started = performance.now();
    hideRandom(hideTokens(hide(text, [...secrets, { name: 'odd', value: '!!token!!' }]).value));
    expect(performance.now() - started).toBeLessThan(TOO_LONG);
  });

  it('is quick, also with many secrets and many lines', () => {
    const lines = Array.from(
      { length: 3000 },
      (_, at) => `link "The price of item ${at}" [e${at}]`,
    );
    const many = Array.from({ length: 100 }, (_, at) => ({
      name: `s${at}`,
      value: `price-fox-${at}`,
    }));
    const started = performance.now();
    expect(hide([...lines, 'price-fox-7'], many).names).toEqual(['s7']);
    expect(performance.now() - started).toBeLessThan(TOO_LONG);
  });

  it('keeps up with a page full of long ones, each full of signs', () => {
    const many = Array.from({ length: 200 }, (_, at) => ({
      name: `s${at}`,
      value: `key-${at}-${'a%2F+b.c/d=e&'.repeat(60)}`,
    }));
    // Some of them the way that an address has them.
    const lines = many.map(
      ({ value }, at) => `Now ${at % 20 === 0 ? encodeURIComponent(value) : value} "and more"`,
    );
    const started = performance.now();
    const hidden = hide(lines, many).value;
    expect(hidden).toEqual(many.map(({ name }) => `Now [secret: ${name}] "and more"`));
    expect(performance.now() - started).toBeLessThan(TOO_LONG);
  });

  it.each([
    ...[["'"], ['\\'], ['\n'], ['\r\n'], ['"'], ['%'], ["'%27"], ['\\5c'], ['\\%5c', '%5c']],
    ...[
      ['\\.', '\\\\\\\\.'],
      ["\\'", "\\\\\\'"],
      ["'\\", "'\\\\\\\\"],
      ['. ', '\\2e  '],
      ['&amp;'],
    ],
  ])(
    'is quick when nothing tells how to read a text: %j',
    (sign, inText = sign) => {
      // A page can put such a one in a password field, and then something like it in its text.
      const signs = sign.repeat(56 / sign.length);
      const odd = [{ name: 'odd', value: `ab${signs}cd1` }];
      for (const times of [24, 36, 49, 400]) {
        // All the letters are there, in the right order.
        const text = `ab${inText.repeat(times)}-${signs.replaceAll(/[^a-z0-9]/g, '')}cd1`;
        expect(hide(text, odd).names).toEqual([]);
      }
      const written = JSON.stringify(odd[0]?.value).replaceAll("'", "''");
      expect(hide(written, odd).value).toBe('"[secret: odd]"');
    },
    TOO_LONG,
  );

  it('hides all of a long one, and never looks into what it put there', () => {
    const long = `${'kX7pQ2-'.repeat(100)}end`;
    const both = [
      { name: 'secret', value: 'secret' },
      { name: 'long', value: long },
    ];
    expect(hide(`a ${long} b "${long}", secret`, both).value).toBe(
      'a [secret: long] b "[secret: long]", [secret: secret]',
    );
    // Something with spaces in it has to be there as it is, up to the end.
    const text = `-----BEGIN-----\n${long}\n-----END-----`;
    expect(hide(`${text} more`, [{ name: 'text', value: text }]).value).toBe('[secret: text] more');
  });

  it('leaves out what could write over the terminal', () => {
    expect(hide('Tea\u001b[2K\u001b[1A\r\u0007 is\u009b1m\there\nnow', []).value).toBe(
      'Tea[2K[1A is1m\there\nnow',
    );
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
      'id [hidden: looks like an AWS key id] token [hidden: looks like a GitHub token]',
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

  it('leaves nothing of two that begin in each other', () => {
    const both = [
      { name: 'first', value: 'plum-tree-9' },
      { name: 'other', value: 'tree-9-and-more' },
    ];
    expect(hide('a plum-tree-9-and-more b', both)).toEqual({
      value: 'a [secret: first][secret: other] b',
      names: ['first', 'other'],
    });
  });

  it('hides a whole key, also when a password is a word in it', () => {
    const shop = [{ name: 'shop', value: 'breadbowl' }];
    expect(hide(`sk_live_breadbowl${'4eC39Hq'.repeat(3)}`, shop).value).toBe(
      '[hidden: looks like a Stripe key]',
    );
  });

  it('leaves the name of a secret as it is, also when it has a password in it', () => {
    const both = [
      { name: 'shop', value: 'github' },
      { name: 'github-key', value: 'plum-tree-9' },
    ];
    const { value: once } = hide('plum-tree-9 and github', both);
    expect(once).toBe('[secret: github-key] and [secret: shop]');
    expect(hide(once, both).value).toBe(once);
    // A page can write anything.
    expect(hide('[secret: github]', both).value).toBe('[secret: [secret: shop]]');
  });

  it('finds one in the outline of a page, which writes each quote twice', () => {
    const outline = `- 'heading "it''s: 4 o''clock" [level=2]'`;
    expect(hide(outline, [{ name: 'shop', value: "it's: 4 o'clock" }]).value).toBe(
      `- 'heading "[secret: shop]" [level=2]'`,
    );
  });

  it('takes the known ones out of a text, and nothing else', () => {
    const key = `ghp_${'b'.repeat(36)}`;
    expect(without(`a ${value}, b ${encodeURIComponent(value)}, ${key}`, secrets)).toBe(
      `a  , b  , ${key}`,
    );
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
    expect(hideTokens('https://a.test/?x-search-api-key=abc12345678')).toBe(
      'https://a.test/?x-search-api-key=[hidden: 11 letters]',
    );
    expect(hideTokens('https://a.test/?next=/in?token=abc12345678')).toBe(
      'https://a.test/?next=/in?token=[hidden: 11 letters]',
    );
    const paging = '{"next_page_token": "CAUQAA12345", "nextPageToken": "CAUQAA12345"}';
    expect(hideTokens(paging)).toBe(paging);
    // What a page sends along with a question. Others only say that someone allowed something.
    const allowed = '{"priorAuthorization": "Not required", "Authorization": "Bearer ';
    expect(hideTokens(`${allowed}kX7pQ2mN9rT4vW8zB3cD"}`)).toBe(
      `${allowed.replace('Bearer ', '')}[hidden: 27 letters]"}`,
    );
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

  it('says what is hidden in an answer, also when the runner hid it before', async () => {
    const lines = ['a [secret: bank], and [secret: other]', 'b [secret: bank]'];
    const page = { look: async () => ({ lines, hidden: [] }) } as unknown as Runner;
    // A page can write anything.
    expect((await sealed(page, async () => secrets).look('t1')).hidden).toEqual(['bank']);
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
