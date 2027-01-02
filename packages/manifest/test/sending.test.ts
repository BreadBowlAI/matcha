import { describe, expect, it } from 'vitest';
import {
  type Asking,
  addressOf,
  blanksOf,
  dataFrom,
  filled,
  groupOf,
  inShort,
  isLent,
  madeIn,
  plainOf,
  readManifest,
  refusalIn,
  restOf,
  type Seen,
  type Sending,
  type Sent,
  seenAt,
  sentFrom,
  waysIn,
  withAlong,
  withBlanksApart,
  withForm,
  writeAsking,
  writeManifest,
  writtenOut,
} from '../src/index.ts';

const code = (steps: string) =>
  `import { click, cookie, form, get, go, json, maybe, number, page, parts, see, send, site } from 'matcha';
   export default site('shop.example', { shortcuts: { tell: ${steps} } });`;
const tell = (steps: string) => {
  const [shortcut] = readManifest(code(steps)).shortcuts;
  if (!shortcut) throw new Error('There is none.');
  return shortcut;
};
const only = (step: string) => tell(`[${step}]`).steps[0] as Sending;

describe('sending something to a site', () => {
  const all = `[
    send('POST /api/comments', {
      post: number('{post}'), text: 'Hi {name}, {text}', tags: ['a', '{tag}'], stars: -1.5,
      loud: false, 'reply-to': null, by: { token: cookie('csrf'), id: number('12345678901234567890') },
    }, { read: { id: 'comment.id' }, headers: { 'x-csrf': cookie('csrf'), 'x-app': 'web' } }),
    send('PATCH /account', form({ about: '{text}', mail: ['a', 'b'] })),
    send('DELETE https://api.shop.example/comments/{id}'),
    send('PUT /likes/{id}', null, { headers: { 'x-app': 'web' } }),
    get('/api/comments/{id}', { text: 'text' }),
  ]`;

  it('says how, where and what, and what to read from the answer', () => {
    const { steps } = tell(all);
    expect(steps).toEqual([
      {
        ...{ do: 'send', method: 'POST', address: '/api/comments' },
        body: {
          all: {
            post: { number: '{post}' },
            text: 'Hi {name}, {text}',
            tags: ['a', '{tag}'],
            stars: -1.5,
            loud: false,
            'reply-to': null,
            by: { all: { token: { cookie: 'csrf' }, id: { number: '12345678901234567890' } } },
          },
        },
        fields: { id: ['comment', 'id'] },
        headers: { 'x-csrf': { cookie: 'csrf' }, 'x-app': 'web' },
      },
      {
        ...{ do: 'send', method: 'PATCH', address: '/account', fields: {}, headers: {} },
        body: { written: 'form', of: { all: { about: '{text}', mail: ['a', 'b'] } } },
      },
      {
        ...{ do: 'send', method: 'DELETE', address: 'https://api.shop.example/comments/{id}' },
        ...{ fields: {}, headers: {} },
      },
      {
        ...{ do: 'send', method: 'PUT', address: '/likes/{id}' },
        ...{ fields: {}, headers: { 'x-app': 'web' } },
      },
      { do: 'get', address: '/api/comments/{id}', fields: { text: ['text'] }, headers: {} },
    ]);
  });

  it('is written the way that it is read', () => {
    const manifest = readManifest(code(all));
    const written = writeManifest(manifest);
    expect(written).toContain("import { cookie, form, get, number, send, site } from 'matcha';");
    expect(written).toContain("    send('DELETE https://api.shop.example/comments/{id}'),");
    expect(written).toContain(
      "    send('PUT /likes/{id}', null, { headers: { 'x-app': 'web' } }),",
    );
    expect(readManifest(written)).toEqual(manifest);
    // Words of ours that are only in a text need nothing.
    const odd = `[send('POST /a', { text: 'cookie(1) \\'number(2)\\'\\n"\\\\' })]`;
    const again = writeManifest(readManifest(code(odd)));
    expect(again).toContain("import { send, site } from 'matcha';");
    expect(readManifest(again)).toEqual(readManifest(code(odd)));
  });

  it('can be the form of a page, which knows by itself where it goes', () => {
    const step = `send('/orders/{id}/edit', { Status: '{status}', Tags: ['a', 'b'], Gift: true }, { read: { saved: '(.notice)' } })`;
    expect(only(step)).toEqual({
      ...{ do: 'send', method: 'POST', address: '/orders/{id}/edit', isOfPage: true, headers: {} },
      fields: { saved: ['(.notice)', 0, '@text'] },
      body: {
        ...{ written: 'form', rest: { page: '/orders/{id}/edit' }, isSure: true },
        of: { all: { Status: '{status}', Tags: ['a', 'b'], Gift: true } },
      },
    });
    expect(blanksOf(tell(`[${step}]`))).toEqual(['id', 'status']);
    expect(writeAsking(only(step))).toBe(step);
    const values = { id: '7', status: 'Sent' };
    expect(filled(only(step), values)).toMatchObject({
      ...{ address: '/orders/7/edit', isOfPage: true },
      body: { of: { all: { Status: 'Sent' } }, rest: { page: '/orders/7/edit' } },
    });
  });

  it('needs a value for each blank, except for what an earlier step reads', () => {
    expect(blanksOf(tell(all))).toEqual(['post', 'name', 'text', 'tag']);
  });

  it('puts values in what is sent, and never takes one for a part of it', () => {
    const [first, second] = tell(all).steps as Sending[];
    if (!first || !second) throw new Error('They are not there.');
    const values = { post: '007', name: '","admin":true,"x":"', text: '{tag}\n&a=b', tag: 'ü' };
    const { body, address } = filled(first, values) as Sending;
    expect(address).toBe('/api/comments');
    expect(() => writtenOut(body)).toThrow('Nobody has looked up {"cookie":"csrf"}');
    const lent = withAlong({ headers: {}, ...(body && { body }) }, (one) =>
      isLent(one) ? 'c00kie"' : one,
    );
    const sent = writtenOut(lent.body);
    expect(sent?.type).toBe('application/json');
    expect(sent?.text).toContain('"id":12345678901234567890');
    // Whoever fills it in looks if that is a number. This only writes it.
    expect(sent?.text).toContain('"post":007');
    expect(JSON.parse(sent?.text.replace('007', '7') ?? '')).toMatchObject({
      ...{ text: 'Hi ","admin":true,"x":", {tag}\n&a=b', tags: ['a', 'ü'], stars: -1.5 },
      ...{ loud: false, 'reply-to': null, by: { token: 'c00kie"' } },
    });
    const form = writtenOut((filled(second, values) as Sending).body);
    expect(form?.type).toMatch(/^application\/x-www-form-urlencoded/);
    expect([...new URLSearchParams(form?.text)]).toEqual([
      ['about', '{tag}\n&a=b'],
      ['mail', 'a'],
      ['mail', 'b'],
    ]);
    expect(writtenOut(undefined)).toBeUndefined();
  });

  it.each([
    [`send()`, "Write it like: send('POST /api/comments', "],
    [
      `send('/api', {})`,
      '"/api" does not begin with POST, PUT, PATCH, DELETE and then the address',
    ],
    [`send('/api')`, "Or send the form of a page: send('/orders/12/edit', { Status: 'Sent' })"],
    [`send('/api', { a: { b: 'c' } })`, 'To send the form of a page, write it like: send('],
    [`send('https://evil.example/a', { a: 'b' })`, 'is no page of shop.example'],
    [`send('post /api', {})`, '"post /api" does not begin with'],
    [`send('GET /api')`, 'send(…) is not for asking. Write it like: get('],
    [`send('POST api', {})`, '"api" is not an address of this site'],
    [`send('POST https://evil.example/a', {})`, 'and that is not on shop.example'],
    [`send('POST //evil.example/a', {})`, 'is not an address of this site'],
    [`send('POST /a', { a: click })`, 'a is nothing to send'],
    [`send('POST /a', { a: 12345678901234567890 })`, "Put them in quotes: number('…')"],
    [`send('POST /a', { '{a}': 1 })`, "The name {a} can't be a blank"],
    [`send('POST /a', { a: '[secret: pass]' })`, 'stands for a secret'],
    [`send('POST /a', { a: number('a {b}') })`, "Write it like: number('{count}')"],
    [`send('POST /a', { a: number(1) })`, "Write it like: number('{count}')"],
    [`send('POST /a', {}, { read: {} })`, 'Say what to read from the answer'],
    [`send('POST /a', {}, { body: {} })`, 'There is no body here. There can be: { read:'],
    [`send('POST /a', {}, 'form')`, 'Only this can come after it: { read:'],
    [`send('POST /a', form('a'))`, 'Write it like: form({'],
    [`send('POST /a', parts('a'))`, 'Write it like: parts({'],
    [`send('POST /a', form({ a: 'b' }, '/edit'))`, 'Say which page has that form: form({'],
    [`send('POST /a', form({ a: 'b' }, cookie('c')))`, 'Say which page has that form: form({'],
    [`send('POST /a', { a: form({ b: 'c' }, page('/d')) })`, 'A form of a page has to be all'],
    [`send('POST /a', { a: parts({ b: 'c' }) })`, 'has to be all that is sent'],
    [
      `send('POST /a', parts({}), { headers: { 'content-type': 'a' } })`,
      'parts(…) says content-type already',
    ],
    [`send('POST /a', form({ a: { b: 'c' } }))`, 'Data goes in one like: json({'],
    [`send('POST /a', form({ a: [['b']] }))`, 'Data goes in one like: json({'],
    [`send('POST /a', { a: json() })`, 'Write it like: json({'],
    [
      `send('POST /a', form({}), { headers: { 'content-type': 'a' } })`,
      'says content-type already',
    ],
    [`send('POST /a', { a: page('search') })`, 'Say which page of this site sends it'],
    [`get('/a', { b: 'c' }, { query: 'a' })`, 'Write it like: query: {'],
    [
      `get('/a', { b: 'c' }, { body: { a: 1 } })`,
      'There is no body here. There can be: { headers:',
    ],
    [`get('PUT /a', { b: 'c' })`, 'get(…) changes nothing, and PUT does'],
    [`send('POST /a', {}, { headers: { cookie: 'a' } })`, 'decides by itself about cookie'],
    [`send('POST /a', {}, { headers: { origin: 'a' } })`, 'decides by itself about origin'],
    [
      `send('POST /a', {}, { headers: { 'Content-Type': 'multipart/form-data' } })`,
      "One with files in it can't be sent like this",
    ],
    [`maybe(send('POST /a'))`, 'Only click, fill, press and see go in there'],
    [`send('POST /a', { a: undefined })`, 'There is no undefined here'],
    [`send('POST /a', { a: +1 })`, "A manifest can't do this"],
  ])('says what is wrong with %s', (wrong, problem) => {
    expect(() => readManifest(code(`[${wrong}]`))).toThrow(problem);
  });

  it('is not for signing in: only steps on a page keep a password in', () => {
    const signIn = `import { send, site } from 'matcha';
      export default site('shop.example', { signIn: [send('POST /login', { a: 'b' })] });`;
    expect(() => readManifest(signIn)).toThrow('It only has steps on a page, and no send(…).');
  });
});

describe('what a page has sent', () => {
  const step = (text: string, type: string) => {
    const body = sentFrom(text, type);
    return writeAsking({
      ...{ do: 'send', method: 'POST', address: '/a', fields: {}, headers: {} },
      ...(body !== undefined && { body }),
    });
  };

  it('can be said in a manifest, with all of its digits', () => {
    const json = '{"id":12345678901234567890,"n":[1.5,-2,true,null],"a b":{"say":"it\'s\\n"}}';
    const written = step(json, 'application/json');
    expect(written).toBe(
      `send('POST /a', { id: number('12345678901234567890'), n: [1.5, -2, true, null], 'a b': { say: 'it\\'s\\n' } })`,
    );
    expect(writtenOut(only(written).body)?.text).toBe(json);
    const form = 'text=a+%26+b&tag=1&tag=2&__proto__=x';
    const said = step(form, 'application/x-www-form-urlencoded; charset=UTF-8');
    expect(said).toBe(`send('POST /a', form({ text: 'a & b', tag: ['1', '2'], __proto__: 'x' }))`);
    // Whatever the page calls it.
    expect(step('{"a":1}', 'application/x-www-form-urlencoded')).toBe(`send('POST /a', { a: 1 })`);
    expect(sentFrom('hello', 'text/plain')).toBeUndefined();
    expect(sentFrom('--x\r\n', 'multipart/form-data; boundary=x')).toBeUndefined();
  });

  it('knows a form in parts, as long as no file is in it', () => {
    const type = 'multipart/form-data; boundary=x1';
    const part = (name: string, text: string, more = '') =>
      `--x1\r\nContent-Disposition: form-data; name="${name}"${more}\r\n\r\n${text}\r\n`;
    const none = '; filename=""\r\nContent-Type: application/octet-stream';
    const sent = `${part('title', 'Tea & "cake"')}${part('to', 'a')}${part('to', 'b')}${part('a%22b', '1\r\n--2')}${part('photo', '', none)}--x1--\r\n`;
    const said = step(sent, type);
    expect(said).toBe(
      `send('POST /a', parts({ title: 'Tea & "cake"', to: ['a', 'b'], 'a"b': '1\\n--2' }))`,
    );
    const out = writtenOut(only(said).body);
    expect(sentFrom(out?.text ?? '', out?.type ?? '')).toEqual(sentFrom(sent, type));
    // What is sent can't end its own part.
    const odd: Sent = { written: 'parts', of: { all: { a: '\r\n------matcha--', b: 'c' } } };
    const again = writtenOut(odd);
    expect(sentFrom(again?.text ?? '', again?.type ?? '')).toEqual({
      ...{ written: 'parts', of: { all: { a: '\n------matcha--', b: 'c' } } },
    });
    const file = '; filename="a.txt"\r\nContent-Type: text/plain';
    expect(sentFrom(`${part('a', 'b')}${part('c', 'd', file)}--x1--\r\n`, type)).toBeUndefined();
    expect(sentFrom(part('a', 'b'), type)).toBeUndefined();
  });

  it('can be the form of a page, with only some of it in other words', () => {
    const step = `send('POST /tea/{id}', form({ price: '{price}' }, page('/tea/{id}/edit')))`;
    expect(writeAsking(only(step))).toBe(step);
    expect(blanksOf(tell(`[${step}]`))).toEqual(['id', 'price']);
    const put = filled(only(step), { id: '7', price: '9' }) as Sending;
    expect(restOf(put)).toEqual({ page: '/tea/7/edit', fields: { price: '9' } });
    // Without that page nobody knows what else is in there.
    expect(() => writtenOut(put.body)).toThrow();
    const form = groupOf([
      ['key', 'a+b'],
      ['price', '5'],
      ['tag', '1'],
      ['tag', '2'],
    ]);
    expect(writtenOut(withForm(put.body, form, restOf(put)?.fields ?? {}))?.text).toBe(
      'key=a%2Bb&price=9&tag=1&tag=2',
    );
    // Nothing for a name takes away what the page has there, like a box that is not ticked any more.
    const none = `send('POST /tea/{id}', form({ tag: [] }, page('/tea/{id}/edit')))`;
    expect(writeAsking(only(none))).toBe(none);
    expect(
      writtenOut(withForm(only(none).body, form, restOf(only(none))?.fields ?? {}))?.text,
    ).toBe('key=a%2Bb&price=5');
    const inParts = `send('POST /tea', parts({ price: '{price}' }, page('/tea/new')))`;
    expect(writeAsking(only(inParts))).toBe(inParts);
  });

  it('has no blanks of its own', () => {
    const apart = (body: Sent) => withBlanksApart({ headers: {}, body })?.body;
    const query = 'query($id: ID) {post(id: $id){id}}';
    expect(apart({ all: { query } })).toEqual({
      all: { query: 'query($id: ID) {post(id: $id){ id }}' },
    });
    expect(apart({ all: { text: 'Say {this} please' } })).toBeUndefined();
    expect(apart({ all: { text: json('{this}') } })).toBeUndefined();
    expect(apart(['a', 1, { cookie: 'b' }])).toEqual(['a', 1, { cookie: 'b' }]);
    expect(withBlanksApart({ headers: { a: '{b}' } })).toBeUndefined();
  });

  it('can have data as a text inside of other data', () => {
    // Like a search on many sites: a form, in JSON, and with JSON in it.
    const params = new URLSearchParams({ query: 'tea', facets: '["a","b"]', page: '0' });
    const text = JSON.stringify({ requests: [{ index: 'Shops', params: params.toString() }] });
    const written = step(text, 'application/json');
    expect(written).toBe(
      `send('POST /a', { requests: [{ index: 'Shops', params: form({ query: 'tea', facets: json(['a', 'b']), page: '0' }) }] })`,
    );
    expect(writtenOut(only(written).body)?.text).toBe(text);
    const filledIn = filled(only(written.replace("'tea'", "'{words}'")), { words: 'a&b="c"' });
    const { requests } = JSON.parse(writtenOut((filledIn as Sending).body)?.text ?? '');
    expect(new URLSearchParams(requests[0].params).get('query')).toBe('a&b="c"');
    // Not everything with a sign in it is data. What can't be written the same way again stays a text.
    for (const plain of [
      'a=b',
      '{x}',
      'x = 1 & y = 2',
      '[1,',
      'https://a.example/?a=b&c=d',
      '{}{}',
    ]) {
      expect(sentFrom(JSON.stringify({ plain }), 'application/json')).toEqual({ all: { plain } });
    }
  });

  it('is plain data again', () => {
    const sent = { all: { a: [{ number: '1' }, { all: { b: { cookie: 'c' } } }], d: null } };
    expect(plainOf(sent)).toEqual({ a: ['1', { b: null }], d: null });
  });
});

const json = (text: string): Sent => ({ written: 'json', of: text });

describe('what only a page of the site has', () => {
  const search = `get('POST https://api.search.example/1/find', { name: 'hits[].name' }, {
    query: { key: page('/shops'), app: 'web', filter: json({ words: '{words}' }) },
    headers: { 'x-id': page('/shops/{town}') }, body: form({ sort: 'new' }),
  })`;

  it('is lent by that page, wherever it goes, and never in the manifest', () => {
    const { steps } = tell(`[${search}]`);
    expect(steps).toEqual([
      {
        ...{ do: 'get', method: 'POST', address: 'https://api.search.example/1/find' },
        fields: { name: ['hits', true, 'name'] },
        query: {
          ...{ key: { page: '/shops' }, app: 'web' },
          filter: { written: 'json', of: { all: { words: '{words}' } } },
        },
        headers: { 'x-id': { page: '/shops/{town}' } },
        body: { written: 'form', of: { all: { sort: 'new' } } },
      },
    ]);
    const manifest = readManifest(code(`[${search}]`));
    const again = writeManifest(manifest);
    expect(again).toContain("import { form, get, json, page, site } from 'matcha';");
    expect(readManifest(again)).toEqual(manifest);
    expect(blanksOf(tell(`[${search}]`))).toEqual(['words', 'town']);
    const step = filled(steps[0] as Asking, { words: 'a "b" & c', town: 'x/y' }) as Asking;
    expect(step.headers).toEqual({ 'x-id': { page: '/shops/x%2Fy' } });
    const lent = withAlong(step, (one) => (isLent(one) ? 'k3y' : one));
    const { searchParams } = new URL(addressOf(lent));
    expect(Object.fromEntries(searchParams)).toEqual({
      ...{ key: 'k3y', app: 'web', filter: '{"words":"a \\"b\\" & c"}' },
    });
  });

  it('is the only thing that opens the way to another host, and that one has to stand there', () => {
    const to = (address: string, more: string) => () =>
      tell(`[get('${address}', { a: 'b' }, ${more})]`);
    const lent = "{ headers: { 'x-key': page('/shops') } }";
    expect(to('https://api.search.example/a', lent)).not.toThrow();
    expect(to('https://api.search.example/{a}?b={c}', lent)).not.toThrow();
    const not = 'that is not on shop.example';
    expect(to('https://api.search.example/a', "{ headers: { 'x-key': cookie('a') } }")).toThrow(
      not,
    );
    expect(to('https://{a}.example/a', lent)).toThrow(not);
    expect(to('https://api.example{a}/a', lent)).toThrow(not);
    expect(to('https://{a}', lent)).toThrow(not);
  });

  it('is taken from the same place', () => {
    const seen: Seen = {
      headers: { 'x-key': 'k3y' },
      query: { key: 'q', filter: { written: 'json', of: { all: { id: 7 } } } },
      body: {
        all: {
          list: [{ number: '12' }, 'b'],
          params: { written: 'form', of: { all: { a: 'c' } } },
        },
      },
    };
    expect(seenAt(seen, ['headers', 'X-Key'])).toBe('k3y');
    expect(seenAt(seen, ['query', 'filter', 'id'])).toBe('7');
    expect(seenAt(seen, ['body', 'list', 0])).toBe('12');
    expect(seenAt(seen, ['body', 'params', 'a'])).toBe('c');
    for (const spot of [
      ['headers', 'x-id'],
      ['body', 'list'],
      ['body', 'list', 'b'],
      ['body', 'params', 'constructor'],
      ['body', 'nothing', 'here'],
    ]) {
      expect(seenAt(seen, spot)).toBeUndefined();
    }
  });
});

describe('a site that says no with "200 OK"', () => {
  it.each([
    [{ errors: [{ message: 'Too long' }, { message: 'Too loud' }] }, 'Too long, Too loud'],
    [{ data: { add: { userErrors: [{ field: 'text', message: 'Empty' }] } } }, 'Empty'],
    [
      { json: { errors: [['RATELIMIT', 'You do that too much']] } },
      'RATELIMIT, You do that too much',
    ],
    [{ error: 'Nope' }, 'Nope'],
    [{ error: { code: 7, detail: 'Not <b>yours</b>' } }, 'Not yours'],
    [{ ok: false, reason: 'closed' }, 'closed'],
    [{ success: false }, '{"success":false}'],
    [{ status: 'error', message: 'Sold out' }, 'Sold out'],
  ])('is heard: %o', (data, words) => {
    expect(refusalIn(data)).toBe(words);
  });

  it.each([
    [{ errors: [], error: null, ok: true, success: true, status: 'ok' }],
    [{ data: { add: { userErrors: [], id: 1 } }, errors: {} }],
    [{ error: false, status: 200 }],
    [{ comments: [{ error: 'in what someone wrote' }] }],
    [[{ error: 'x' }]],
    ['error'],
    [null],
  ])('is not made up: %o', (data) => {
    expect(refusalIn(data)).toBeUndefined();
  });
});

describe('what a site says about the thing that it made', () => {
  it.each([
    [{ redirect: '/tea/shop/issues/9' }, { answer: '/tea/shop/issues/9' }],
    [
      { id: 280, number: 9, title: 'Tea', html_url: 'https://a.test/9', body: 'Long story' },
      { answer: 'number 9, https://a.test/9', title: 'Tea' },
    ],
    [{ id: '12345678901234567890', done: true }, { answer: 'id 12345678901234567890' }],
    [{ note: { id: 7, text: 'Buy tea' }, ok: true }, { answer: 'note id 7' }],
    [
      { data: { update: { note: { id: 7, name: `${'Tea '.repeat(30)}` }, errors: [] } } },
      { answer: 'note id 7', name: 'Tea '.repeat(30).trim() },
    ],
    // What comes after the "?" can be a key.
    [{ url: '/done?token=abc#top' }, { answer: '/done' }],
  ])('is its number, where it is, and what it is called: %o', (data, says) => {
    expect(madeIn(data)).toEqual(says);
  });

  it('is cut only when someone asks for that, because half a secret is not recognised', () => {
    const name = 'Tea '.repeat(30).trim();
    const place = `/${'a/'.repeat(90)}`;
    expect(inShort({ answer: place, name })).toEqual({
      ...{ answer: place, name: `${'Tea '.repeat(20)}…` },
    });
  });

  it('has all digits of a long number', () => {
    const data = dataFrom('{"id":1234567890123456789,"count":12}');
    expect(madeIn(data)).toEqual({ answer: 'id 1234567890123456789' });
    expect(data).toEqual({ id: '1234567890123456789', count: 12 });
  });

  const all = (some: Record<string, Sent>): Sent => ({ all: some });
  it.each<[string, Sent, object]>([
    ['a part of it', all({ done: true, title: 'Mug' }), { title: 'Tea', done: 'false' }],
    ['what is not in the answer', all({ sort: 'up', secret: 'x' }), { title: 'Tea' }],
    ['what only the browser knows', all({ note: { cookie: 'csrf' } }), { title: 'Tea' }],
    [
      'a list of changes',
      [all({ op: 'replace', path: '/done', value: false })],
      { title: 'Tea', done: 'false' },
    ],
    [
      'a form',
      { written: 'form', of: all({ 'task[priority]': '4', 'task[id]': '7' }) },
      { title: 'Tea', priority: '4' },
    ],
    [
      'all of it, for one change',
      all({ done: false, note: 'a', priority: 4, color: '', bucket: 0, a: 1, b: 2, c: 3 }),
      { title: 'Tea', note: 'Hot', priority: '4', a: '1', b: '2' },
    ],
  ])('is what is there now for what was sent: %s', (_, body, says) => {
    const task = {
      id: 7,
      title: 'Tea',
      done: false,
      note: 'Hot',
      priority: 4,
      color: '',
      bucket: 0,
    };
    const answer = { ...task, a: 1, b: 2, c: 3, owner: 'ada', op: null };
    expect(madeIn(answer, body)).toEqual({ answer: 'id 7', ...says });
  });

  it('is only what was sent, when it has no number and no place', () => {
    expect(madeIn({ name: 'Ada', state: 'closed' }, all({ state: 'closed' }))).toEqual({
      state: 'closed',
    });
  });

  it.each([
    [{ ok: true }],
    [{ note: { id: 7 }, by: { id: 1 } }],
    [{ id: 'tea-and-toast', token: 'abc' }],
    [{ url: 'javascript:alert(1)', link: 'Read more' }],
    [{ url: `/${'a'.repeat(300)}` }],
    [[{ id: 1 }]],
    ['7'],
    [null],
  ])('is not made up: %o', (data) => {
    expect(madeIn(data)).toBeUndefined();
  });
});

it('says what can be read from an answer', () => {
  const data = { comment: { id: 1, by: { name: 'Ada' } }, all: [{ id: 1 }, { id: 2, a: 'b' }] };
  expect(waysIn(data, 3)).toEqual({ ways: ['comment.id', 'comment.by.name', 'all[].id'], more: 1 });
  expect(waysIn(undefined, 3)).toEqual({ ways: [], more: 0 });
});
