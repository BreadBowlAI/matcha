import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  blanksOf,
  type Doing,
  filled,
  fits,
  isOn,
  lostIn,
  type Manifest,
  readAsking,
  readManifest,
  rulesAt,
  types,
  usageOf,
  writeManifest,
} from '../src/index.ts';

const linkedin = `
import { email, image, phone, site } from 'matcha';

const contact = [email.hide(), phone.hide()];

export default site('linkedin.com', {
  everywhere: [...contact],
  pages: {
    '/in/{person}': { photo: image.linksTo('/in/*').hide() },
  },
});
`;
const read: Manifest = {
  signIn: [],
  signUp: [],
  shortcuts: [],
  site: 'linkedin.com',
  everywhere: [{ hide: 'email' }, { hide: 'phone' }],
  pages: [{ address: '/in/{person}', rules: [{ hide: 'image', linksTo: '/in/*', name: 'photo' }] }],
};

describe('reading a manifest', () => {
  it('turns the code into plain data', () => {
    expect(readManifest(linkedin)).toEqual(read);
  });

  it('knows the site from however it is written', () => {
    const siteIn = (name: string) =>
      readManifest(`import { site } from 'matcha'; export default site('${name}', {})`).site;
    expect(siteIn('https://www.LinkedIn.com/in/jane')).toBe('linkedin.com');
    // Every ministry has a part of gov.uk, and each is a site of its own.
    expect(siteIn('https://www.gov.uk/contact')).toBe('www.gov.uk');
    expect(siteIn('uk.linkedin.com')).toBe('uk.linkedin.com');
    expect(siteIn('127.0.0.1:8080')).toBe('127.0.0.1:8080');
    // Below this one, strangers have a place. But it is a site too.
    expect(siteIn('www.httpbin.org')).toBe('httpbin.org');
    expect(() => siteIn('com')).toThrow(/only the end/);
  });

  const inside = (code: string) => `import { image, email, site } from 'matcha';
export default site('a.com', { everywhere: [
  ${code}
] });`;

  it.each([
    ['image.blur()', 'There is no .blur()'],
    ['image', 'Number 1 in everywhere does not say what to do with it. End it with .hide().'],
    ['image.hide', 'Write it with brackets: .hide()'],
    ['image.hide().linksTo("/x")', 'Nothing comes after .hide(). Put .linksTo() before it.'],
    ['email.linksTo("/x").hide()', 'Only an image can have .linksTo().'],
    ['image.linksTo("x").hide()', 'is not the start of an address'],
    ['image.linksTo("/{a b}").hide()', "can't be read"],
    ['phone.hide()', "Import it first: import { phone } from 'matcha'"],
    ['person.hide()', 'There is no person here. It can use: site, image, email, phone'],
    ['"image"', 'is not something to hide'],
  ])('says what is wrong with %s, and on which line', (code, problem) => {
    expect(() => readManifest(inside(code))).toThrow(problem);
    expect(() => readManifest(inside(code))).toThrow(/^Line [23]: /);
  });

  it.each([
    ['process.exit()', 'no process here'],
    ['fetch("https://evil.example")', 'no fetch here'],
    ['(() => image.hide())()', "A manifest can't do this"],
    ['new Function("return 1")()', "A manifest can't do this"],
    ['image.constructor("return process")()', 'There is no .constructor()'],
    ['image["hide"]()', 'Write it with brackets: .hide()'],
    ['import("node:fs")', "A manifest can't do this"],
    [`\`\${image}\``, 'Only text can go in a text'],
    ['[].map(alert)', 'There is no alert here'],
    ['image.hide(email)', 'Nothing goes in the brackets'],
  ])('never runs anything: %s', (code, problem) => {
    expect(() => readManifest(inside(code))).toThrow(problem);
  });

  it.each([
    ['import fs from "node:fs";', "A manifest can only import from 'matcha'"],
    ['import all from "matcha";', "There is no all in 'matcha'"],
    ['import { blur } from "matcha";', "There is no blur in 'matcha'"],
    ['let x = 1;', 'A manifest only has import, const and export default.'],
    ['while (true) {}', 'A manifest only has import, const and export default.'],
    ['', 'It has to end with: export default site('],
    ['export default 1', 'It has to end with: export default site('],
    ['export default 1 + 1', "A manifest can't do this"],
    ['const x: string = "a";', 'A manifest needs no types of its own.'],
    [
      'import { site } from "matcha"; export default site("a.com")',
      "Say what to hide: site('a.com'",
    ],
    [
      'import { site } from "matcha"; export default site("a.com", { always: [] })',
      'and no always.',
    ],
  ])('takes nothing else: %s', (code, problem) => {
    expect(() => readManifest(code)).toThrow(problem);
  });

  it('says what to type when it gets the name of a file', () => {
    expect(() => readManifest('sites/linkedin.ts')).toThrow(
      expect.objectContaining({ next: 'manifest set - < sites/linkedin.ts' }),
    );
  });

  it.each(['docs/12-manifests.md', 'apps/cli/guide.md'])('takes every example in %s', (file) => {
    const text = readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    const all = [...text.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code = '']) => code);
    // The automations have a test of their own.
    const examples = all.filter((code) => !code.includes(' automation('));
    expect(examples.length).toBeGreaterThan(0);
    const sites = new Set(examples.map((code) => readManifest(code).site));
    expect([...sites].sort()).toEqual(['crates.io', 'linkedin.com']);
  });

  it('is done with a hostile one in no time', () => {
    const lists = Array.from(
      { length: 60 },
      (_, at) => `const a${at + 1} = [...a${at}, ...a${at}];`,
    );
    const start = performance.now();
    for (const code of [
      `const a0 = ['x', 'y'];\n${lists.join('\n')}`,
      `const a = ${'['.repeat(20_000)}`,
      `const a = ${'['.repeat(20_000)}${']'.repeat(20_000)};`,
      `const a = '${'x'.repeat(60_000)}';`,
      `const a = 'xxxxxxxxxx';\n${Array.from({ length: 50 }, (_, at) => `const ${'b'.repeat(at + 1)} = \`\${${at ? 'b'.repeat(at) : 'a'}}\${${at ? 'b'.repeat(at) : 'a'}}\`;`).join('\n')}`,
    ]) {
      expect(() => readManifest(code)).toThrow();
    }
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('the comment above a shortcut', () => {
  it('is for whoever uses it, and is still there when Matcha writes the file', () => {
    const { shortcuts, ...rest } = readManifest(`import { go, site } from 'matcha';
      // About the file.
      export default site('a.com', {
        shortcuts: { // Not above one.
          // size: Small or Large.
          // More on this.
          buy: [go('/buy/{size}')], // Behind it.

          // Not right above it.

          /**
           * All
           * orders.
           */
          orders: [
            // Inside.
            go('/orders'),
          ],
          home: [go('/')],
        },
      });`);
    expect(shortcuts.map(({ about }) => about)).toEqual([
      'size: Small or Large.\nMore on this.',
      'All\norders.',
      undefined,
    ]);
    const written = writeManifest({ ...rest, shortcuts });
    expect(written).toContain('    // size: Small or Large.\n    // More on this.\n    buy: [');
    expect(readManifest(written)).toEqual({ ...rest, shortcuts });
  });
});

describe('writing a manifest', () => {
  it('gives code that says the same', () => {
    expect(readManifest(writeManifest(read))).toEqual(read);
    expect(writeManifest({ ...read, pages: [] })).toBe(`import { email, phone, site } from 'matcha';

export default site('linkedin.com', {
  everywhere: [email.hide(), phone.hide()],
});
`);
  });
});

describe('shortcuts', () => {
  const code = (steps: string, more = '') => `
import { click, fill, go, image, press, see, site } from 'matcha';
${more}
export default site('shop.example', {
  shortcuts: {
    buy: ${steps},
  },
});
`;
  const stepsOf = (steps: string, more?: string) =>
    readManifest(code(steps, more)).shortcuts[0]?.steps;
  const steps: Doing[] = [
    { do: 'go', address: '/find?q={what}' },
    { do: 'click', name: '{what} > Add to cart' },
    { do: 'set', name: "Buyer's name", value: '{name}' },
    { do: 'key', key: 'Enter' },
    { do: 'see', text: 'Total' },
  ];
  const buy = { name: 'buy', steps };

  it('are steps with a name, and with blanks for what is different each time', () => {
    const written = `[
      go('/find?q={what}'), click('{what} > Add to cart'),
      fill("Buyer's name", '{name}'), press('Enter'), see('Total'),
    ]`;
    expect(stepsOf(written)).toEqual(steps);
    expect(blanksOf(buy)).toEqual(['what', 'name']);
    expect(usageOf(buy)).toBe('buy what=… name=…');
    // Steps that several of them begin with need to be there only once.
    const open = `const open = [go('/cart'), click('Pay')];`;
    expect(stepsOf(`[...open, see('Thanks')]`, open)).toHaveLength(3);
    expect(stepsOf(`[go('https://pay.shop.example/now')]`)).toHaveLength(1);
  });

  it('are written the way that they are read', () => {
    const manifest = {
      site: 'shop.example',
      everywhere: [],
      pages: [],
      signIn: [],
      signUp: [],
      shortcuts: [buy],
    };
    expect(readManifest(writeManifest(manifest))).toEqual(manifest);
    const both = { ...read, shortcuts: [{ ...buy, name: 'send-it' }] };
    expect(readManifest(writeManifest(both))).toEqual(both);
  });

  it.each([
    [`[]`, 'Give the steps of buy in a list'],
    [`click('Buy')`, 'Give the steps of buy in a list'],
    [`['Buy']`, "Number 1 in buy is not a step, like click('Send')"],
    [`[click('A'), image.hide()]`, 'Number 2 in buy is not a step'],
    [`[click]`, 'Number 1 in buy is not a step'],
    [`[click()]`, "Write it like: click('Send')"],
    [`[click('A', 'B')]`, "Write it like: click('Send')"],
    [`[fill('Name')]`, "Write it like: fill('Message', '{text}')"],
    [`[see(' ')]`, "Write it like: see('Sent')"],
    [`[press('Control+V')]`, 'Control+V is not a key'],
    [`[go('orders')]`, '"orders" is not an address of this site'],
    [`[go('//evil.example/x')]`, 'is not an address of this site'],
    [`[go('javascript:alert(1)')]`, 'is not an address of this site'],
    [`[go('https://evil.example/shop.example')]`, 'and that is not on shop.example'],
    [`[wait(5)]`, 'There is no wait here'],
    [`[click('A')], "send it": [click('B')]`, '"send it" is not a name to type'],
  ])('say what is wrong with %s', (wrong, problem) => {
    expect(() => readManifest(code(wrong))).toThrow(problem);
  });

  it('take a value as it is, and never as a part of the steps', () => {
    const values = { what: 'tea & {name}/../x?', name: '{what}' };
    expect(steps.slice(0, 3).map((step) => filled(step, values))).toEqual([
      { do: 'go', address: '/find?q=tea%20%26%20%7Bname%7D%2F..%2Fx%3F' },
      { do: 'click', name: 'tea & {name}/../x? > Add to cart' },
      { do: 'set', name: "Buyer's name", value: '{what}' },
    ]);
    // Other brackets are only text.
    const odd: Doing = { do: 'see', text: '{} {1} { a }' };
    expect(blanksOf({ steps: [odd] })).toEqual([]);
    expect(filled(odd, {})).toEqual(odd);
  });
});

describe('signing up and signing in', () => {
  const words =
    'click, code, email, fill, get, go, maybe, my, passkey, password, press, see, site, via';
  const code = (what: string) =>
    `import { ${words} } from 'matcha';\nexport default site('shop.example', { ${what} });`;
  const none = { site: 'shop.example', everywhere: [], pages: [], shortcuts: [] };

  it('are steps too, with what only the login has', () => {
    const manifest = readManifest(
      code(`
        signUp: [
          go('/join'), fill('Full name', '{name}'), fill('Email', my.email),
          fill('Password', password.new(16)), fill('Repeat it', my.password), click('Join'),
          fill('Code', code.fromEmail()), click('Verify'), see('Hello'),
        ],
        signIn: {
          // The quickest.
          passkey: [go('/login'), click('Use a passkey', my.passkey)],
          password: [
            go('/login'), fill('User', my.username), fill('Password', my.password), press('Enter'),
            maybe(fill('Code', my.code), click('Verify')), see('My orders'),
          ],
          google: [go('/login'), click('Google'), via('www.google.com')],
        },`),
    );
    const signUp: Doing[] = [
      { do: 'go', address: '/join' },
      { do: 'set', name: 'Full name', value: '{name}' },
      { do: 'own', name: 'Email', what: 'email' },
      { do: 'own', name: 'Password', what: 'new password', length: 16 },
      { do: 'own', name: 'Repeat it', what: 'password' },
      { do: 'click', name: 'Join' },
      { do: 'own', name: 'Code', what: 'code from email' },
      { do: 'click', name: 'Verify' },
      { do: 'see', text: 'Hello' },
    ];
    const login: Doing = { do: 'go', address: '/login' };
    expect(manifest).toEqual({
      ...none,
      signUp: [{ name: '', steps: signUp }],
      signIn: [
        {
          ...{ name: 'passkey', about: 'The quickest.' },
          steps: [login, { do: 'click', name: 'Use a passkey', passkey: 'mine' }],
        },
        {
          name: 'password',
          steps: [
            login,
            { do: 'own', name: 'User', what: 'username' },
            { do: 'own', name: 'Password', what: 'password' },
            { do: 'key', key: 'Enter' },
            {
              do: 'maybe',
              steps: [
                { do: 'own', name: 'Code', what: 'code' },
                { do: 'click', name: 'Verify' },
              ],
            },
            { do: 'see', text: 'My orders' },
          ],
        },
        {
          name: 'google',
          steps: [login, { do: 'click', name: 'Google' }, { do: 'via', site: 'google.com' }],
        },
      ],
    });
    const written = writeManifest(manifest);
    const used = 'click, code, fill, go, maybe, my, password, press, see, site, via';
    expect(written).toContain(`import { ${used} } from 'matcha';`);
    expect(readManifest(written)).toEqual(manifest);
    const touch = "signUp: { touch: [go('/join'), click('Make one', passkey.new())] }";
    const withPasskey = readManifest(code(touch));
    expect(writeManifest(withPasskey)).toContain("click('Make one', passkey.new())");
    expect(readManifest(writeManifest(withPasskey))).toEqual(withPasskey);
  });

  it.each([
    ['signIn: []', 'Write it like: signIn: [go('],
    ["signUp: 'google'", 'Write it like: signUp: [go('],
    ['signUp: { email: [] }', 'Give the steps of email in signUp in a list'],
    ["signUp: { 'my email': [click('A')] }", '"my email" is not a name to type'],
    ["signIn: [click('A'), 'B']", 'Number 2 in signIn is not a step'],
    ["signIn: [go('https://evil.example/login')]", 'and that is not on shop.example'],
    // Something of a login has one place to go.
    ["signIn: [click('Go', my.password)]", "Write it like: fill('…', my.password)"],
    ["signIn: [fill('Key', my.passkey)]", "Write it like: click('Use a passkey', my.passkey)"],
    ['signIn: [see(my.email)]', "Write it like: see('Sent')"],
    ["signUp: [fill('Password', password)]", 'Say password.new(), or my.password'],
    ["signUp: [fill('Password', password.new)]", 'Write it with brackets: .new()'],
    ["signUp: [fill('Password', password.make())]", 'no password.make(), only password.new()'],
    ["signUp: [fill('Password', password.new(4))]", 'It takes 8 to 64'],
    ["signUp: [fill('Code', code.fromEmail(6))]", 'Write it like: code.fromEmail().'],
    ["signIn: [fill('Phone', my.phone)]", "A manifest can't do this"],
    // Each has what the other must not.
    ["signIn: [fill('Password', password.new())]", 'password.new() is for signUp'],
    ["signIn: [click('Make one', passkey.new())]", 'passkey.new() is for signUp'],
    ["signUp: [fill('Code', my.code)]", 'has no my.code yet'],
    ["signUp: [fill('Password', my.password)]", 'Make the password first'],
    ["signUp: [click('Use one', my.passkey)]", 'Use passkey.new()'],
    ["signUp: [get('/me', { name: 'name' })]", 'only has steps on a page'],
    [
      "signIn: [fill('A', code.fromEmail()), fill('B', code.fromEmail())]",
      'a code from an email only once',
    ],
    ["shortcuts: { a: [fill('Password', my.password)] }", 'That is for signIn and signUp.'],
    ["shortcuts: { a: [click('Google'), via('google.com')] }", 'That is for signIn and signUp.'],
    // Nobody could tell when to stop waiting.
    ["signIn: [maybe(click('Later'))]", 'say what is there each time'],
    ["signIn: [maybe(click('Later')), press('Enter')]", 'say what is there each time'],
    ["signIn: [maybe(press('Enter')), see('Hello')]", 'Begin with what shows up sometimes'],
    ["signIn: [maybe(go('/x')), see('Hello')]", 'Only click, fill, press and see go in there'],
    ["signIn: [maybe(), see('Hello')]", 'Begin with what shows up sometimes'],
    ["signIn: [go('/login'), via('google.com')]", 'right after the click that goes there'],
    ["signIn: [click('Google'), via('com')]", 'only the end'],
  ])('say what is wrong with %s', (what, problem) => {
    expect(() => readManifest(code(what))).toThrow(problem);
  });
});

describe('asking a site for its data', () => {
  const code = (steps: string) =>
    `import { click, cookie, get, go, see, site } from 'matcha';
     export default site('shop.example', { shortcuts: { find: ${steps} } });`;
  const find = (steps: string) => {
    const [shortcut] = readManifest(code(steps)).shortcuts;
    if (!shortcut) throw new Error('There is none.');
    return shortcut;
  };
  const all = `[
    get('/search.json?q={words}', { key: 'items[0].key', "count": 'total' }),
    get('https://api.shop.example/{key}', { name: '..{words}.name', 'price': 'prices[-1]["a.b"]' }, {
      headers: { 'x-csrf-token': cookie('csrf'), accept: 'text/x-tea' },
    }),
  ]`;

  it('says where to ask, what to read from the answer, and what to send along', () => {
    const steps: Doing[] = [
      {
        ...{ do: 'get', address: '/search.json?q={words}', headers: {} },
        fields: { key: ['items', 0, 'key'], count: ['total'] },
      },
      {
        ...{ do: 'get', address: 'https://api.shop.example/{key}' },
        fields: { name: [{ any: '{words}' }, 'name'], price: ['prices', -1, 'a.b'] },
        headers: { 'x-csrf-token': { cookie: 'csrf' }, accept: 'text/x-tea' },
      },
    ];
    const shortcut = find(all);
    expect(shortcut.steps).toEqual(steps);
    const none = { everywhere: [], pages: [], signIn: [], signUp: [] };
    const manifest = { site: 'shop.example', ...none, shortcuts: [shortcut] };
    const written = writeManifest(manifest);
    expect(written).toContain("import { cookie, get, site } from 'matcha';");
    expect(readManifest(written)).toEqual(manifest);
  });

  it('can have a list of each kind, with a name', () => {
    const shortcut = find(`[
      get('/all?q={words}', { count: 'total', teas: { name: 'teas[].name' }, shops: { name: 'shops[name={town}].id' } }),
    ]`);
    expect(shortcut.steps).toMatchObject([
      { fields: { 'teas.name': ['teas', true, 'name'], 'shops.name': { length: 3 } } },
    ]);
    expect(blanksOf(shortcut)).toEqual(['words', 'town']);
    const none = { everywhere: [], pages: [], signIn: [], signUp: [] };
    const manifest = { site: 'shop.example', ...none, shortcuts: [shortcut] };
    const written = writeManifest(manifest);
    expect(written).toContain("teas: { name: 'teas[].name' }");
    expect(readManifest(written)).toEqual(manifest);
  });

  it('needs no value for what an earlier one reads', () => {
    expect(blanksOf(find(all))).toEqual(['words']);
    // In the other order nobody has read it yet.
    const other = `[get('/{key}', { name: 'name' }), get('/a', { key: 'key' }), go('/{key}/{name}')]`;
    expect(blanksOf(find(other))).toEqual(['key']);
  });

  it('puts values in the address, and in the way to what it reads', () => {
    const [, second] = find(all).steps;
    if (!second) throw new Error('There is none.');
    expect(filled(second, { key: 'a/b', words: 'tea.x' })).toMatchObject({
      address: 'https://api.shop.example/a%2Fb',
      fields: { name: [{ any: 'tea.x' }, 'name'], price: ['prices', -1, 'a.b'] },
    });
    // What an address begins with is one itself.
    const [step] = find(`[get('{next}&n={n}', { name: 'name' })]`).steps;
    const values = { next: 'https://shop.example/a?b=1', n: '&' };
    expect(step && filled(step, values)).toMatchObject({
      address: 'https://shop.example/a?b=1&n=%26',
    });
  });

  it.each([
    [`[get('/a')]`, 'Say what to read from the answer. Write it like: get('],
    [`[get('/a', {})]`, 'Say what to read from the answer'],
    [`[get('/a', 'title')]`, 'Say what to read from the answer'],
    [`[get('a', { a: 'a' })]`, '"a" is not an address of this site. Write it like: get('],
    [`[get('https://evil.example/', { a: 'a' })]`, 'and that is not on shop.example'],
    [`[get('/a', { a: 'items.[].a' })]`, '"items.[].a" does not say where a is'],
    [`[get('/a', { a: '' })]`, '"" does not say where a is'],
    [`[get('/a', { a: ['b'] })]`, 'This does not say where a is'],
    [`[get('/a', { a: {} })]`, 'Say what to read from the answer'],
    [`[get('/a', { a: { b: { c: 'c' } } })]`, 'This does not say where b is'],
    [`[get('/a', { 'a b': 'a' })]`, '"a b" is not a name for a field'],
    [
      `[get('/a', { a: 'a' }, { method: 'POST' })]`,
      'There is no method here. There can be: { headers:',
    ],
    [`[get('/a', { a: 'a' }, { headers: { cookie: 'a=b' } })]`, 'decides by itself about cookie'],
    [`[get('/a', { a: 'a' }, { headers: { 'Sec-Fetch-Site': 'x' } })]`, 'decides by itself about'],
    [`[get('/a', { a: 'a' }, { headers: { 'x y': 'b' } })]`, '"x y" is not the name of a header'],
    [`[get('/a', { a: 'a' }, { headers: { x: 'a\\nb' } })]`, 'Give x a text, or a cookie'],
    [`[get('/a', { a: 'a' }, { headers: { x: cookie() } })]`, "'x-csrf-token': cookie('csrf')"],
    [`[get('/a', { a: 'a' }, { headers: { x: cookie } })]`, 'Give x a text, or a cookie'],
    [
      `[get('/a', { a: 'a' }, { headers: { x: '[hidden h1: 40 letters]' } })]`,
      'stands for a secret',
    ],
    [`[get('/a', { a: cookie('b') })]`, 'This does not say where a is'],
    [`[cookie('b')]`, 'Number 1 in find is not a step'],
    [
      `[get('/a', { id: 'items[].id' }), go('/{id}')]`,
      '{id} is from a list, so it could be any of them. Read one, like items[0].id. Only a get(…) can be asked for each one.',
    ],
    [
      `[get('/a', { a: 'x[].a' }), get('/b', { b: 'x[].b' }), get('/{a}/{b}', { c: 'c' })]`,
      '{a} and {b} are from two lists, and nobody can say which belong together',
    ],
    [
      `[get('/a', { a: 'x[].a' }), get('/{a}', { b: 'b' }), go('/{b}')]`,
      '{b} is from a list, so it could be any of them',
    ],
  ])('says what is wrong with %s', (wrong, problem) => {
    expect(() => readManifest(code(wrong))).toThrow(problem);
  });
});

describe('one step by itself', () => {
  it('is the same as in a manifest', () => {
    const steps = [
      "get('/a/{id}?q=1', { a: 'x[].a' }, { headers: { 'x-csrf': cookie('csrf') } })",
      "send('PUT /a/{id}', { n: number('{n}'), own: json({ a: [1, null] }) }, { read: { id: 'id' } })",
      "send('POST /a', form({ a: 'b' }, page('/a/new')))",
      "send('DELETE /a/{id}')",
    ];
    const words = 'cookie, form, get, json, number, page, send, site';
    const [all] = readManifest(
      `import { ${words} } from 'matcha';
       export default site('example.com', { shortcuts: { all: [${steps.join(', ')}] } });`,
    ).shortcuts;
    expect(steps.map((step) => readAsking(step))).toEqual(all?.steps);
  });

  it.each([
    ["get('/a', { a: 'a' }); send('PUT /a')", 'has to be one step'],
    ["click('Save')", 'There is no click here. A step can use: get, send, cookie'],
    ['get', 'has to be one step'],
    ["send('PUT /a', { a: process.env })", 'There is no process here'],
    ["send('PUT /a', { a: 1 + 1 })", "A step can't do this"],
    ["send('PUT /a', { a: () => 1 })", "A step can't do this"],
    ["send('PUT /a', { a: 'b'", 'put "…" around the whole step'],
    ["get(/a, { a: 'a' })", 'put "…" around the whole step'],
    ["get('/a')", 'Say what to read from the answer'],
  ])('refuses %s', (step, problem) => {
    expect(() => readAsking(step)).toThrow(problem);
  });
});

describe('where a rule holds', () => {
  it('covers the site and all below it, and no other', () => {
    const at = (address: string) => rulesAt(read, address).map(({ hide }) => hide);
    expect(at('https://www.linkedin.com/feed')).toEqual(['email', 'phone']);
    expect(at('http://linkedin.com/')).toEqual(['email', 'phone']);
    expect(at('https://uk.linkedin.com/in/jane/?trk=x#top')).toEqual(['email', 'phone', 'image']);
    expect(at('blob:https://www.linkedin.com/1-2')).toEqual(['email', 'phone']);
    for (const other of [
      'https://notlinkedin.com/in/jane',
      'https://linkedin.com.evil.example/in/jane',
      'https://evil.example/linkedin.com',
      'about:blank',
      'nonsense',
    ]) {
      expect(at(other)).toEqual([]);
    }
    expect(isOn('127.0.0.1:81', 'http://127.0.0.1:81/x')).toBe(true);
    expect(isOn('127.0.0.1:81', 'http://127.0.0.1:82/x')).toBe(false);
  });

  it('compares addresses by their parts', () => {
    const like = (pattern: string, address: string) => fits(pattern, address, 'a.com');
    expect(like('/in/{person}', 'https://a.com/in/jane/')).toBe(true);
    expect(like('/in/{person}', 'https://a.com/in/jane/posts')).toBe(false);
    expect(like('/in/{person}', 'https://a.com/in/')).toBe(false);
    expect(like('/in/*', 'https://www.a.com/in/jane/posts?x=1')).toBe(true);
    expect(like('/in/*', 'https://b.com/in/jane')).toBe(false);
    expect(like('/', 'https://a.com')).toBe(true);
    expect(like('/find?q=*', 'https://a.com/find?q=tea')).toBe(true);
    expect(like('/app#/box/{id}', 'https://a.com/app#/box/7')).toBe(true);
    expect(like('/a.b(c)', 'https://a.com/a.b(c)')).toBe(true);
    expect(like('/a.b', 'https://a.com/axb')).toBe(false);
    expect(like('https://cdn.b.com/people/*', 'https://cdn.b.com/people/1.jpg')).toBe(true);
    expect(like('https://*.b.com/*', 'https://cdn.b.com/1.jpg')).toBe(true);
  });

  it('is quick, also with an address that was made to be slow', () => {
    const start = performance.now();
    fits('/*a*a*a*a*a*b', `https://a.com/${'a'.repeat(1_000_000)}`, 'a.com');
    fits('/{a}-{b}-{c}-{d}-{e}{f}!', `https://a.com/${'-'.repeat(1_000)}`, 'a.com');
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe('what a new one does not hide any more', () => {
  const lost = (next: Partial<Manifest>) => lostIn(read, { ...read, ...next });

  it('is nothing when it hides as much, or more', () => {
    expect(lost({})).toEqual([]);
    expect(lost({ everywhere: [...read.everywhere, { hide: 'image' }], pages: [] })).toEqual([]);
    const all = [{ address: '/in/{person}', rules: [{ hide: 'image' as const, name: 'face' }] }];
    expect(lost({ pages: all })).toEqual([]);
  });

  it('is named otherwise', () => {
    expect(lost({ everywhere: [{ hide: 'email' }] })).toEqual(['phone']);
    expect(lost({ pages: [] })).toEqual(['photo on /in/{person}']);
    const others = [{ address: '/in/{x}', rules: read.pages[0]?.rules ?? [] }];
    expect(lost({ pages: others })).toEqual(['photo on /in/{person}']);
    const less = [
      {
        address: '/in/{person}',
        rules: [{ hide: 'image' as const, linksTo: '/in/a*', name: 'photo' }],
      },
    ];
    expect(lost({ pages: less })).toEqual(['photo on /in/{person}']);
  });
});

it('gives an editor types that know what is right and what is wrong', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-types-'));
  try {
    const wrong = [
      'image.blur()',
      'image',
      'email.linksTo("/x").hide()',
      'image.linksTo("in").hide()',
      'image.hide().hide()',
    ];
    await writeFile(join(folder, 'matcha.d.ts'), types);
    await writeFile(join(folder, 'good.ts'), linkedin);
    await writeFile(
      join(folder, 'bad.ts'),
      `import { click, code, cookie, email, fill, form, get, go, image, json, maybe, my, number, page, passkey, password, press, see, send, site, via } from 'matcha';
export const all = [
${wrong.map((code) => `  site('a.com', { everywhere: [${code}] }),`).join('\n')}
  site('a.com', { always: [] }),
  site('a.com', { pages: { 'in/x': {} } }),
  site('a.com', { shortcuts: { buy: [go('/cart'), click('Pay', 'Now')] } }),
  site('a.com', { shortcuts: { buy: [go('cart')] } }),
  site('a.com', { shortcuts: { buy: click('Pay') } }),
  site('a.com', { shortcuts: { buy: [email.hide()] } }),
  site('a.com', { shortcuts: { buy: [get('/a.json')] } }),
  site('a.com', { shortcuts: { buy: [get('a.json', { a: 'a' })] } }),
  site('a.com', { shortcuts: { buy: [get('/a.json', { a: 'a' }, { headers: { a: get } })] } }),
  site('a.com', { shortcuts: { buy: [get('{a}', { a: 'a[].b' }, { headers: { a: cookie('a'), b: 'c' } })] } }),
  site('a.com', { signIn: [fill('Password', password)] }),
  site('a.com', { signIn: [click('Go', my.password)] }),
  site('a.com', { signIn: [fill('Key', my.passkey)] }),
  site('a.com', { signIn: [maybe()] }),
  site('a.com', { signIn: click('Go') }),
  site('a.com', { shortcuts: { buy: [go('{next}'), fill('Name', '{name}'), press('Enter')] } }),
  site('a.com', {
    signUp: [fill('Password', password.new(16)), fill('Code', code.fromEmail()), see('Hello')],
    signIn: {
      touch: [click('Use a passkey', my.passkey)],
      google: [click('Google'), via('google.com')],
      both: [maybe(fill('Code', my.code), click('Go')), click('Make one', passkey.new())],
    },
  }),
  site('a.com', {
    shortcuts: {
      tell: [
        send('POST /a', { n: number('{n}'), all: [true, null, { b: cookie('c') }] }, { read: { id: 'id' } }),
        send('DELETE https://a.com/{id}'), send('/a/{id}/edit', { Name: '{name}', Tags: ['a', 'b'] }),
        send('PUT {next}', form({ a: json({ b: 1 }) }), { headers: { a: page('/b') } }),
      ],
    },
  }),
  site('a.com', { shortcuts: { tell: [send('/a')] } }),
  site('a.com', { shortcuts: { tell: [send('GET /a')] } }),
  site('a.com', { shortcuts: { tell: [send('POST /a', { a: get })] } }),
  site('a.com', { shortcuts: { tell: [get('PUT /a', { a: 'a' })] } }),
  site('a.com', { shortcuts: { tell: [send('POST /a', { n: number(3) })] } }),
];
import { automation, on } from 'matcha';
export default automation(['a.com'], async ({ month }) => {
  const shop = on('a.com');
  await shop.go('/a');
  await shop.fill('Gift', true);
  const all: { id: number }[] = await shop.get('/a', { id: '[].id' });
  await shop.send('PUT /a', form({ a: month }), { headers: { a: cookie('b') } }); await shop.send('/a/edit', { Gift: true });
  if (await shop.has('Next')) await shop.find({ words: 'tea' });
  await shop.go('a');
  await shop.fill('Gift');
  await shop.click('Pay', 'Now');
  return all.map((one) => one.id);
});
export const other = automation('a.com', async () => {});
`,
    );
    const tsc = resolve(import.meta.dirname, '../../../node_modules/.bin/tsc');
    const flags = ['--noEmit', '--strict', '--module', 'esnext', '--types', ''];
    const { stdout } = await promisify(execFile)(
      tsc,
      [...flags, 'matcha.d.ts', 'good.ts', 'bad.ts'],
      { cwd: folder },
    ).catch((error) => error);
    const lines = [...stdout.matchAll(/^(\w+)\.ts\((\d+),/gm)].map(([, file, line]) => [
      file,
      line,
    ]);
    expect(new Set(lines.map(String))).toEqual(
      new Set(
        [
          ...[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22],
          ...[41, 42, 43, 44, 45, 55, 56, 57, 60],
        ].map((line) => `bad,${line}`),
      ),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
