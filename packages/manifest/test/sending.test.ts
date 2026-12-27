import { describe, expect, it } from 'vitest';
import {
  blanksOf,
  filled,
  plainOf,
  readManifest,
  refusalIn,
  type Sending,
  type Sent,
  sentFrom,
  waysIn,
  withBlanksApart,
  writeAsking,
  writeManifest,
  writtenOut,
} from '../src/index.ts';

const code = (steps: string) =>
  `import { click, cookie, get, go, maybe, number, see, send, site } from 'matcha';
   export default site('shop.example', { shortcuts: { tell: ${steps} } });`;
const tell = (steps: string) => {
  const [shortcut] = readManifest(code(steps)).shortcuts;
  if (!shortcut) throw new Error('There is none.');
  return shortcut;
};
const only = (step: string) => tell(`[${step}]`).steps[0] as Sending;
const noCookies = (name: string): string => {
  throw new Error(`No ${name}`);
};

describe('sending something to a site', () => {
  const all = `[
    send('POST /api/comments', {
      post: number('{post}'), text: 'Hi {name}, {text}', tags: ['a', '{tag}'], stars: -1.5,
      loud: false, 'reply-to': null, by: { token: cookie('csrf'), id: number('12345678901234567890') },
    }, { read: { id: 'comment.id' }, headers: { 'x-csrf': cookie('csrf'), 'x-app': 'web' } }),
    send('PATCH /account', { about: '{text}', mail: ['a', 'b'] }, { as: 'form' }),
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
        ...{ do: 'send', method: 'PATCH', address: '/account', as: 'form' },
        ...{ body: { all: { about: '{text}', mail: ['a', 'b'] } }, fields: {}, headers: {} },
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
    expect(written).toContain("import { cookie, get, number, send, site } from 'matcha';");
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

  it('needs a value for each blank, except for what an earlier step reads', () => {
    expect(blanksOf(tell(all))).toEqual(['name', 'text', 'tag', 'post']);
  });

  it('puts values in what is sent, and never takes one for a part of it', () => {
    const [first, second] = tell(all).steps as Sending[];
    if (!first || !second) throw new Error('They are not there.');
    const values = { post: '007', name: '","admin":true,"x":"', text: '{tag}\n&a=b', tag: 'ü' };
    const { body, address } = filled(first, values) as Sending;
    expect(address).toBe('/api/comments');
    const sent = writtenOut({ body: body as Sent }, () => 'c00kie"');
    expect(sent?.type).toBe('application/json');
    expect(sent?.text).toContain('"id":12345678901234567890');
    // Whoever fills it in looks if that is a number. This only writes it.
    expect(sent?.text).toContain('"post":007');
    expect(JSON.parse(sent?.text.replace('007', '7') ?? '')).toMatchObject({
      ...{ text: 'Hi ","admin":true,"x":", {tag}\n&a=b', tags: ['a', 'ü'], stars: -1.5 },
      ...{ loud: false, 'reply-to': null, by: { token: 'c00kie"' } },
    });
    const form = writtenOut(filled(second, values) as Sending, noCookies);
    expect(form?.type).toMatch(/^application\/x-www-form-urlencoded/);
    expect([...new URLSearchParams(form?.text)]).toEqual([
      ['about', '{tag}\n&a=b'],
      ['mail', 'a'],
      ['mail', 'b'],
    ]);
    expect(writtenOut({}, noCookies)).toBeUndefined();
  });

  it.each([
    [`send()`, "Write it like: send('POST /api/comments', "],
    [
      `send('/api', {})`,
      '"/api" does not begin with POST, PUT, PATCH, DELETE and then the address',
    ],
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
    [`send('POST /a', {}, 'form')`, 'Only this can come after what you send: { read:'],
    [`send('POST /a', {}, { as: 'xml' })`, "It is sent as JSON, or as: 'form'"],
    [`send('POST /a', 'a', { as: 'form' })`, 'A form has names with texts'],
    [`send('POST /a', { a: { b: 'c' } }, { as: 'form' })`, 'A form has names with texts'],
    [`send('POST /a', { a: [['b']] }, { as: 'form' })`, 'A form has names with texts'],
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
    const { body, as } = sentFrom(text, type) ?? {};
    return writeAsking({
      ...{ do: 'send', method: 'POST', address: '/a', fields: {}, headers: {} },
      ...(body !== undefined && { body }),
      ...(as && { as }),
    });
  };

  it('can be said in a manifest, with all of its digits', () => {
    const json = '{"id":12345678901234567890,"n":[1.5,-2,true,null],"a b":{"say":"it\'s\\n"}}';
    const written = step(json, 'application/json');
    expect(written).toBe(
      `send('POST /a', { id: number('12345678901234567890'), n: [1.5, -2, true, null], 'a b': { say: 'it\\'s\\n' } })`,
    );
    expect(writtenOut(only(written), noCookies)?.text).toBe(json);
    const form = 'text=a+%26+b&tag=1&tag=2&__proto__=x';
    const said = step(form, 'application/x-www-form-urlencoded; charset=UTF-8');
    expect(said).toBe(
      `send('POST /a', { text: 'a & b', tag: ['1', '2'], __proto__: 'x' }, { as: 'form' })`,
    );
    // Whatever the page calls it.
    expect(step('{"a":1}', 'application/x-www-form-urlencoded')).toBe(`send('POST /a', { a: 1 })`);
    expect(sentFrom('hello', 'text/plain')).toBeUndefined();
    expect(sentFrom('--x\r\n', 'multipart/form-data; boundary=x')).toBeUndefined();
  });

  it('has no blanks of its own', () => {
    const query = 'query($id: ID) {post(id: $id){id}}';
    expect(withBlanksApart({ all: { query } })).toEqual({
      all: { query: 'query($id: ID) {post(id: $id){ id }}' },
    });
    expect(withBlanksApart({ all: { text: 'Say {this} please' } })).toBeUndefined();
    expect(withBlanksApart({ all: { text: '{this}' } })).toBeUndefined();
    expect(withBlanksApart(['a', 1, { cookie: 'b' }])).toEqual(['a', 1, { cookie: 'b' }]);
  });

  it('is plain data again', () => {
    const sent = { all: { a: [{ number: '1' }, { all: { b: { cookie: 'c' } } }], d: null } };
    expect(plainOf(sent)).toEqual({ a: ['1', { b: null }], d: null });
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

it('says what can be read from an answer', () => {
  const data = { comment: { id: 1, by: { name: 'Ada' } }, all: [{ id: 1 }, { id: 2, a: 'b' }] };
  expect(waysIn(data, 3)).toEqual({ ways: ['comment.id', 'comment.by.name', 'all[].id'], more: 1 });
  expect(waysIn(undefined, 3)).toEqual({ ways: [], more: 0 });
});
