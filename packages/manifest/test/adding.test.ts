import { describe, expect, it } from 'vitest';
import { withShortcut } from '../src/adding.ts';
import { readManifest } from '../src/read.ts';
import type { Shortcut } from '../src/shortcuts.ts';

const find: Shortcut = {
  name: 'find',
  steps: [
    {
      ...{ do: 'get', address: '/api/teas?q={words}', fields: { title: ['teas', true, 'title'] } },
      headers: { 'x-csrf': { cookie: 'csrf' } },
    },
  ],
};
const add = (code: string, shortcut = find) => withShortcut(code, readManifest(code), shortcut);

const byHand = `// Our own notes about the shop.
import { email, site } from 'matcha';

export default site('shop.example', {
  // Nobody needs these.
  everywhere: [email.hide()],
});
`;

describe('putting a shortcut in a manifest', () => {
  it('leaves what someone wrote as it is, with their notes', () => {
    const code = add(byHand);
    expect(code).toContain('// Our own notes about the shop.');
    expect(code).toContain('  // Nobody needs these.\n  everywhere: [email.hide()],\n');
    expect(readManifest(code)).toEqual({ ...readManifest(byHand), shortcuts: [find] });
  });

  it('puts it beside the others, and in place of the one before', () => {
    const two = add(add(byHand), { ...find, name: 'other' });
    expect(readManifest(two).shortcuts.map(({ name }) => name)).toEqual(['find', 'other']);
    const next = add(two, { ...find, about: 'Like green tea' });
    expect(readManifest(next).shortcuts).toHaveLength(2);
    expect(next.match(/\bfind: \[/g)).toHaveLength(1);
    expect(next).toContain('// Like green tea');
  });

  it('leaves nothing of the one before, also not what was said about it', () => {
    const code = add(byHand, { ...find, about: 'Like green tea\nand black tea' });
    expect(add(add(code))).toBe(add(byHand));
  });

  it.each([
    ['on one line', `import { site } from 'matcha';\nexport default site('shop.example', {});\n`],
    [
      'with a note at the end',
      `import { go, site } from 'matcha';
export default site('shop.example', {
  shortcuts: {
    top: [go('/top')], // The best ones
  },
});
`,
    ],
    [
      'without a comma at the end',
      `import { go, site } from 'matcha';
export default site('shop.example', { shortcuts: { top: [go('/top')] } });
`,
    ],
  ])('works for one %s', (_, code) => {
    const { shortcuts } = readManifest(add(code));
    expect(shortcuts.at(-1)).toEqual(find);
    if (code.includes('best')) expect(add(code)).toContain("top: [go('/top')], // The best ones");
  });
});

describe('a long step', () => {
  const long: Shortcut = {
    name: 'find',
    steps: [
      {
        ...{ do: 'get', method: 'POST', address: '/api/teas', headers: { 'x-app': 'a, (b' } },
        fields: {
          title: ['teas', true, 'title'],
          price: ['teas', true, 'price', 'in euros, with tax'],
        },
        body: { all: { query: "it's {words}", tags: ['one', { all: { two: 'three' } }] } },
      },
    ],
  };

  it('has each part on a line of its own, and says the same', () => {
    const code = add(byHand, long);
    expect(code).toContain(`    find: [
      get(
        'POST /api/teas',
        { title: 'teas[].title', price: 'teas[].price.in euros, with tax' },
        {
          headers: { 'x-app': 'a, (b' },
          body: { query: 'it\\'s {words}', tags: ['one', { two: 'three' }] },
        },
      ),
    ],`);
    expect(readManifest(code).shortcuts).toEqual([long]);
  });
});
