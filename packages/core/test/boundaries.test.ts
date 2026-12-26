import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const packages = resolve(import.meta.dirname, '../..');

/** These packages hold the rules. Keeping them pure is what lets people swap the rest. */
const mayImport: Record<string, string[]> = {
  protocol: ['tldts', 'zod'],
  blanks: ['@matcha/protocol', 'zod'],
  // The last one is only a word in there: what a manifest has to import.
  manifest: ['@matcha/protocol', 'acorn', 'matcha'],
  core: ['@matcha/protocol', '@matcha/blanks', '@matcha/manifest'],
};

it.each(Object.entries(mayImport))('%s touches nothing outside', (name, allowed) => {
  const files = globSync('src/**/*.ts', { cwd: join(packages, name) });
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const code = readFileSync(join(packages, name, file), 'utf8');
    const imports = [...code.matchAll(/(?:^import|\bfrom|\bimport\()\s?'([^']+)'/gm)]
      .map(([, name]) => name)
      .filter((name) => !name?.startsWith('.') && !name?.startsWith(','));
    expect(allowed, file).toEqual(expect.arrayContaining(imports));
    expect(code, file).not.toMatch(/\b(process|fetch|console)\s*[.(]/);
  }
});
