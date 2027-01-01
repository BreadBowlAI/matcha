import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readAutomation } from '../src/index.ts';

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

  it.each(['docs/14-automations.md', 'apps/cli/guide.md'])('takes every example in %s', (file) => {
    const text = readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    const all = [...text.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code = '']) => code);
    const examples = all.filter((code) => code.includes(' automation('));
    expect(examples.length).toBeGreaterThan(0);
    for (const code of examples)
      expect(readAutomation(stripTypeScriptTypes(code)).sites).not.toEqual([]);
  });
});
