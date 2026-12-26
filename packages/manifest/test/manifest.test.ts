import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  fits,
  isOn,
  lostIn,
  type Manifest,
  readManifest,
  rulesAt,
  types,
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
    expect(() => siteIn('com')).toThrow(/shared by strangers/);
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
    ['export default 1', "A manifest can't do this"],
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
    const examples = [...text.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code = '']) => code);
    expect(examples.length).toBeGreaterThan(0);
    for (const code of examples) expect(readManifest(code).site).toBe('linkedin.com');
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
      `import { email, image, site } from 'matcha';
export const all = [
${wrong.map((code) => `  site('a.com', { everywhere: [${code}] }),`).join('\n')}
  site('a.com', { always: [] }),
  site('a.com', { pages: { 'in/x': {} } }),
];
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
      new Set([3, 4, 5, 6, 7, 8, 9].map((line) => `bad,${line}`)),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
