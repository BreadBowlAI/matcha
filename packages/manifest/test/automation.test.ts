import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { framed, readAutomation } from '../src/index.ts';

const inside = (work: string, sites = "['shop.example.com']") =>
  `import { automation, on } from 'matcha';\nexport default automation(${sites}, ${work});`;

describe('reading an automation', () => {
  it('knows where it goes and what it needs, without running it', () => {
    const code = inside(
      'async ({ month, size = 3, kind: what }) => {}',
      "['https://www.Stripe.com', 'notion.so', 'stripe.com']",
    );
    expect(readAutomation(code)).toMatchObject({
      sites: ['stripe.com', 'notion.so'],
      blanks: [
        { name: 'month', isNeeded: true },
        { name: 'size', isNeeded: false },
        { name: 'kind', isNeeded: true },
      ],
      takesAll: false,
    });
    expect(readAutomation(inside('async () => {}'))).toMatchObject({ blanks: [], takesAll: false });
    expect(readAutomation(inside('async (row) => {}'))).toMatchObject({ takesAll: true });
    expect(readAutomation(inside('async ({ a, ...row }) => {}'))).toMatchObject({
      ...{ blanks: [{ name: 'a' }], takesAll: true },
    });
    expect(readAutomation(inside('function ({ a } = {}) {}'))).toMatchObject({
      blanks: [{ name: 'a' }],
    });
  });

  it('leaves each line where it was', () => {
    const code = `import {
  automation,
  on as at,
} from 'matcha';
const MOST = 3;
export default automation(['a.com'], async () => {
  await at('a.com').go('/');
});`;
    const { code: ready } = readAutomation(code);
    expect(ready.split('\n')).toHaveLength(code.split('\n').length);
    expect(ready.split('\n')[6]).toBe("  await at('a.com').go('/');");
    expect(ready).not.toMatch(/\b(?:import|export)\b/);
    expect(ready).toContain('on: at');
  });

  it('knows which names nothing in it makes', () => {
    const needed = (work: string, before = '') => {
      const { code } = readAutomation(`${before}${inside(work)}`);
      return JSON.parse(/matcha\.needs\((\{.*?\})\);/.exec(code)?.[1] ?? '');
    };
    expect(needed("async () => {\n  log('a');\n  log(Math.max(1, b.c));\n}")).toEqual({
      ...{ log: 3, Math: 4, b: 4 },
    });
    const own = `async ({ month, kind: what = 'a', ...rest }) => {
      const { a, of: [first, { deep }], ...others } = rest;
      for (const [name, one] of first) { try { one.log(name); } catch { continue; } }
      outer: for (let at = 0; at < 3; at++) { if (at) continue outer; }
      function add(x, y = x, ...z) { return { add, other: y, [deep]: z, log: arguments }; }
      class Tea { size = 3; static make() { return new Tea(); } }
      try { add(a, others); } catch (error) { on(error.message); }
      return typeof log === 'undefined' ? [what, month, MOST, Tea].map((each) => each) : late();
    }`;
    expect(needed(own, 'const MOST = 3; const late = () => MOST;')).toEqual({});
  });

  it.each([
    [
      `import fs from 'node:fs';`,
      `Line 1: An automation can only import from 'matcha', and not from "node:fs"`,
    ],
    [
      `import { go } from 'matcha';`,
      "Line 1: An automation can't import go. Say on which site: on('shop.example.com').go(…)",
    ],
    [
      `import * as all from 'matcha';`,
      "Line 1: An automation can't import *. There is automation, on",
    ],
    [`export const a = 1;`, 'Line 1: An automation has only one export'],
    [`export * from 'matcha';`, 'Line 1: An automation has only one export'],
    [`const a = 1;`, 'It has to end with export default automation(…). Like this:'],
    [`\nconst a = ;`, 'Line 2: Unexpected token.'],
    [`export default async () => {};`, 'Line 1: Write it like this:'],
    [inside('work'), 'Line 2: Write it like this:'],
    [inside('async () => {}', "'a.com'"), 'Line 2: Write it like this:'],
    [inside('async () => {}', '[]'), 'Line 2: Name the sites that it is for.'],
    [inside('async () => {}', '[site]'), 'Line 2: Name each site in quotes'],
    [inside('async () => {}', "[...['a.com']]"), 'Line 2: Name each site in quotes'],
    [inside('async () => {}', "['com']"), 'com'],
    [inside('async () => {}, 1'), 'Line 2: Write it like this:'],
  ])('says what is wrong: %s', (code, problem) => {
    expect(() => readAutomation(code)).toThrow(problem);
  });

  it('takes only the lines of one, and finds out where it goes', () => {
    const read = (code: string) => {
      const whole = framed(code);
      return readAutomation(stripTypeScriptTypes(whole.code), whole.isBare);
    };
    const code = `import { on } from 'matcha';
const SHOP = 'http://127.0.0.1:80';
const shop = on('shop.example.com'), page = on(SHOP);
type Tea = { id: number };
const all: Tea[] = await shop.get('/teas');
for (const one of all) await on(\`notes.test\`).send('POST /a', form({ id: one.id }));
return all; // the end`;
    const { sites, blanks, code: ready } = read(code);
    expect(sites).toEqual(['shop.example.com', '127.0.0.1', 'notes.test']);
    expect(blanks).toEqual([]);
    expect(ready.split('\n')[4]).toBe(`const all${' '.repeat(7)} = await shop.get('/teas');`);
    expect(ready).not.toMatch(/\bimport\b/);
    // One that says itself what it is stays as it is.
    expect(framed(inside('async () => {}'))).toEqual({
      ...{ code: inside('async () => {}'), isBare: false },
    });
    expect(() => read('return 1;')).toThrow("It says no site. Begin with one: const shop = on('");
    const unknown = "const a = await on('a.com').get('/');\nawait on(a.link).go('/');";
    expect(() => read(unknown)).toThrow("Line 2: Say the site in quotes, like on('");
    expect(() => read("let a = 'a.com';\na = b;\non(a);")).toThrow('Line 3: Say the site');
    expect(() => read('on();')).toThrow('Line 1: Say the site in quotes');
    expect(() => read("on(...['a.com']);")).toThrow('Line 1: Say the site in quotes');
    const other = "on('a.com');\nimport fs from 'fs';";
    expect(() => read(other)).toThrow(`Line 2: An automation can only import from 'matcha'`);
    const renamed = "import { on as at, form } from 'matcha';\nat('a.com');";
    expect(() => read("import * as all from 'matcha';")).toThrow('Line 1: Leave out the import.');
    expect(() => read(renamed)).toThrow('It says no site.');
    expect(() => read("on('a.com').go('/';")).toThrow();
  });

  it.each(['docs/14-automations.md', 'apps/cli/guide.md'])('takes every example in %s', (file) => {
    const text = readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    const all = [...text.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code = '']) => code);
    const examples = all.filter((code) => code.includes(' automation('));
    expect(examples.length).toBeGreaterThan(0);
    for (const code of examples)
      expect(readAutomation(stripTypeScriptTypes(code)).sites).not.toEqual([]);
  });

  it.each([
    ['apps/cli/guide.md', /^matcha run <<'END'\n(.*?)^END$/gms],
    ['apps/cli/src/mcp.ts', /^export const program = `(.*?)`;$/gms],
  ])('takes every program in %s that stands there as it is typed', (file, where) => {
    const text = readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    const all = [...text.matchAll(where)].map(([, code = '']) => code);
    expect(all.length).toBeGreaterThan(0);
    for (const code of all) {
      const whole = framed(code.replaceAll(/\\(?=[`$])/g, ''));
      const { sites } = readAutomation(stripTypeScriptTypes(whole.code), whole.isBare);
      expect(sites).toEqual(['shop.example.com']);
    }
  });
});
