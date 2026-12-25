import { describe, expect, it } from 'vitest';
import { compare, cut, folded, lineOf, linesWith, narrow, startOf, tidy } from '../src/index.ts';

const outline = `- generic [ref=e1]:
  - banner [ref=e2]:
    - link "Home" [ref=e3] [cursor=pointer]:
      - /url: /home
      - generic [ref=e4]: Home
  - generic [ref=e5]:
    - generic [ref=e6]: "|"
    - heading "News" [level=1] [ref=e7]
    - table [ref=e8]:
      - rowgroup [ref=e9]:
        - row "1. Tea is good" [ref=e10]:
          - cell "1." [ref=e11]:
            - generic [ref=e12]: "1."
          - cell "Tea is good" [ref=e13]:
            - link "Tea is good" [ref=e14] [cursor=pointer]:
              - /url: https://tea.test/a?b=c
        - row [ref=e15]:
          - cell [ref=e16]
    - textbox "Search" [ref=e17]: matcha
    - button [ref=e18] [cursor=pointer]
    - generic [ref=e19] [cursor=pointer]: Clickable box
`;

describe('tidy', () => {
  const lines = tidy(outline);

  it('keeps words, addresses, and everything that can be used', () => {
    const page = lines.join('\n');
    expect(page).toContain('link "Home" [e3] -> /home');
    expect(page).toContain('link "Tea is good" [e14] -> https://tea.test/a?b=c');
    expect(page).toContain('textbox "Search" [e17]: matcha');
    expect(page).toContain('button [e18]');
    expect(page).toContain('generic "Clickable box" [e19]');
  });

  it('drops empty boxes and repeated words', () => {
    const page = lines.join('\n');
    expect(page.match(/Home/g)).toHaveLength(1);
    for (const gone of ['rowgroup', 'cursor=pointer', 'e16', '"|"']) {
      expect(page).not.toContain(gone);
    }
    expect(page.length).toBeLessThan(outline.length / 2);
  });

  it('puts words back together that only look different', () => {
    const count = '- generic [ref=e1]:\n  - strong [ref=e2]: "2"\n  - text: items left';
    expect(tidy(count)).toEqual(['2 items left']);
    const mixed = `- paragraph [ref=e1]:
  - text: Read
  - strong [ref=e2]: this
  - text: ", then the"
  - link "guide" [ref=e3]:
    - /url: /guide
  - text: or run
  - code [ref=e4]: npm i`;
    expect(tidy(mixed)).toEqual(['Read this, then the link "guide" [e3] -> /guide or run npm i']);
  });

  it('writes links to the same site as paths', () => {
    const link = (url: string) =>
      tidy(`- link "A" [ref=e1]:\n  - /url: ${url}`, 'https://a.test/shop/tea?x=1')[0];
    expect(link('cups')).toBe('link "A" [e1] -> /shop/cups');
    expect(link('"#top"')).toBe('link "A" [e1] -> /shop/tea?x=1#top');
    expect(link('https://a.test/b')).toBe('link "A" [e1] -> /b');
    expect(link('https://b.test/b')).toBe('link "A" [e1] -> https://b.test/b');
    expect(link('javascript:void(0)')).toBe('link "A" [e1]');
    expect(
      tidy('- iframe [ref=e1]:\n  - link "A" [ref=e2]:\n    - /url: b', 'https://a.test/'),
    ).toEqual(['iframe', '  link "A" [e2] -> b']);
  });

  it('reads lines that Chromium wraps in quotes', () => {
    const wrapped = `- 'link "Tell HN: it''s \\"on\\"" [ref=e1] [cursor=pointer]':
  - /url: /item?id=1
- 'text: "a: b"'
- textbox "Notes" [ref=e2]: "one: \\"two\\" \\x41"
- 'button "Go: now" [ref=e3]'
- generic [ref=e4]: "\uf005"`;
    expect(tidy(wrapped, 'https://hn.test/')).toEqual([
      'link "Tell HN: it\'s \\"on\\"" [e1] -> /item?id=1',
      'a: b',
      'textbox "Notes" [e2]: one: "two" A',
      'button "Go: now" [e3]',
    ]);
  });

  it('writes one thing on one line, with everything it says', () => {
    const card = `- list [ref=e1]:
  - listitem [ref=e2]:
    - link [ref=e3] [cursor=pointer]:
      - /url: /tea
      - img "Tea pot" [ref=e4]
    - link [ref=e5] [cursor=pointer]:
      - /url: /tea
      - heading "Tea pot" [level=3] [ref=e6]
      - generic [ref=e7]: Green
    - generic [ref=e8]:
      - text: "$7"
      - generic [ref=e9]: "|"
      - button "Buy" [ref=e10]
  - listitem [ref=e11]:
    - paragraph [ref=e12]: Nothing more`;
    expect(tidy(card, 'https://a.test/')).toEqual([
      'list',
      '  listitem: link "Tea pot Green" [e5] -> /tea | $7 | button "Buy" [e10]',
      '  Nothing more',
    ]);
  });

  it('keeps a paragraph whole, without the numbers of its notes', () => {
    const text = `- paragraph [ref=e1]:
  - text: Green tea is a
  - link "tea" [ref=e2] [cursor=pointer]:
    - /url: /tea
  - superscript [ref=e3]:
    - link "[2]" [ref=e4] [cursor=pointer]:
      - /url: "#note-2"
  - emphasis [ref=e5]:
    - link "from China" [ref=e6] [cursor=pointer]:
      - /url: /china
  - text: "."
- generic [ref=e7]:
  - text: "["
  - link "json" [ref=e8] [cursor=pointer]:
    - /url: /json
  - text: "] ["
  - link "text" [ref=e9] [cursor=pointer]:
    - /url: /text
  - text: "]"`;
    expect(tidy(text, 'https://a.test/')).toEqual([
      'Green tea is a link "tea" [e2] -> /tea link "from China" [e6] -> /china',
      'link "json" [e8] -> /json',
      'link "text" [e9] -> /text',
    ]);
  });

  it('writes headings, lists to choose from and fields in few words', () => {
    const form = `- heading "Tea" [level=2] [ref=e1]:
  - link "#" [ref=e2]:
    - /url: "#tea"
- combobox "Size" [ref=e3]:
  - option "Small"
  - option "Large" [selected]
- textbox "Mail" [ref=e4]:
  - /placeholder: you@tea.test
  - text: ada@tea.test
- separator [ref=e5]
- img [ref=e6]`;
    expect(tidy(form, 'https://a.test/')).toEqual([
      '## Tea',
      'combobox "Size" [e3]: Large (or: Small)',
      'textbox "Mail" [e4] (you@tea.test): ada@tea.test',
    ]);
  });

  it('gives a ref to what can be used, and to keys that must be saved unseen', () => {
    const page = `- generic [ref=e1]: Your key
- generic [ref=e2]: tea9aQ81hdk2Lm77xW
- generic [ref=e3] [cursor=pointer]: Copy`;
    expect(tidy(page)).toEqual([
      'Your key',
      'generic [e2]: tea9aQ81hdk2Lm77xW',
      'generic "Copy" [e3]',
    ]);
  });

  it('never drops a line it does not understand', () => {
    expect(tidy('- something: new\n- ??? odd [ref=e1] line')).toHaveLength(2);
  });
});

const films = tidy(`- table [ref=e1]:
  - rowgroup [ref=e2]:
    - row [ref=e3]:
      - columnheader "Title" [ref=e4]
      - columnheader "Awards" [ref=e5]
      - columnheader "Link" [ref=e6]
  - rowgroup [ref=e7]:
    - row "Hugo 5 More" [ref=e8]:
      - cell "Hugo" [ref=e9]
      - cell "5" [ref=e10]
      - cell "More" [ref=e11]:
        - link "More" [ref=e12] [cursor=pointer]:
          - /url: /hugo
    - row [ref=e13]:
      - cell "Amy" [ref=e14]
      - cell [ref=e15]
      - cell "Buy" [ref=e16] [cursor=pointer]
    - row [ref=e17]:
      - cell "A B" [ref=e18]:
        - link "A" [ref=e19]
        - link "B" [ref=e20]
      - cell "2" [ref=e21]`);

describe('tables', () => {
  it('have one line for each row, and keep what can be used', () => {
    expect(films).toEqual([
      'table',
      '  columns: Title | Awards | Link',
      '  row: Hugo | 5 | link "More" [e12] -> /hugo',
      '  row: Amy | - | cell "Buy" [e16]',
      '  row: link "A" [e19] link "B" [e20] | 2',
    ]);
  });

  it('know what a ref in a row is', () => {
    expect(lineOf(films, 'e12')).toBe('link "More" [e12] -> /hugo');
    expect(lineOf(films, 'e20')).toBe('link "B" [e20]');
    expect(lineOf(films, 'e16')).toBe('cell "Buy" [e16]');
    expect(lineOf(films, 'e99')).toBeUndefined();
  });

  it('are found with the names of their columns, and those with their rows', () => {
    expect(narrow(films, { find: 'amy' })).toEqual([films[0], films[1], films[3]]);
    expect(narrow(films, { find: 'awards' })).toEqual(films);
    expect(narrow(films, { actions: true })[0]).toBe(films[2]);
    expect(linesWith(films, ['amy'])).toEqual([films[1], films[3]]);
  });
});

describe('the best lines for some words', () => {
  const page = tidy(`- main [ref=e1]:
  - heading "Tea pot" [level=1] [ref=e2]
  - paragraph [ref=e3]: The price of tea was high in 1800, and everyone was talking about it.
  - paragraph [ref=e4]: Pricey things.
  - generic [ref=e5]: Price
  - generic [ref=e6]: $7
  - link "12 likes" [ref=e7]
  - paragraph [ref=e8]: Nothing to do with it.`);

  it('are short, use the whole word, and bring what is next to a label', () => {
    expect(linesWith(page, ['price', 'likes']).map((line) => line.trim())).toEqual([
      '# Tea pot',
      'The price of tea was high in 1800, and everyone was talking about it.',
      'Pricey things.',
      'Price',
      '$7',
      'link "12 likes" [e7]',
    ]);
    expect(linesWith(page, ['like']).map((line) => line.trim())).toEqual([
      '# Tea pot',
      'link "12 likes" [e7]',
    ]);
    expect(linesWith(page, ['(a'])).toHaveLength(1);
  });
});

describe('narrow', () => {
  const lines = ['list', '  listitem', '    link "Tea" [e1]', '  text "Coffee"', 'button "Go"'];

  it('keeps what matches, and what is around it', () => {
    expect(narrow(lines, { find: 'TEA' })).toEqual(lines.slice(0, 3));
    expect(narrow(lines, { find: 'coffee' })).toEqual([lines[0], ...lines.slice(2)]);
    expect(narrow(lines, { actions: true })).toEqual([lines[2], lines[4]]);
    expect(narrow(lines, { find: 'go', actions: true })).toEqual(['button "Go"']);
    expect(narrow(lines, {})).toEqual(lines);
  });

  it('keeps the whole row or card that a word is in', () => {
    const page = [
      'list',
      '  listitem',
      '    link "Tea" [e1]',
      '    "by Ada"',
      '    "17,893 words"',
      '    "easy to read"',
      '  listitem',
      '    link "Mug" [e2]',
    ];
    expect(narrow(page, { find: 'easy' })).toEqual(page.slice(0, 6));
  });

  it('keeps the start of a card that is too big to keep whole', () => {
    const tags = Array.from({ length: 20 }, (_, at) => `    link "Tag ${at}"`);
    const card = ['listitem', '  link "Tea" [e1]', '  "by Ada"', '  list', ...tags];
    const found = narrow([...card, 'listitem', '  link "Mug" [e2]'], { find: 'tag 12' });
    expect(found.slice(0, 4)).toEqual(card.slice(0, 4));
    expect(found).toContain('    link "Tag 12"');
    expect(found.length).toBeLessThan(10);
  });

  it('keeps the buttons that belong to a word', () => {
    const page = ['Color', 'list', '  radio "Light" [e1]', '  radio "Dark" [e2]', 'Size'];
    expect(narrow(page, { find: 'color' })).toEqual(page.slice(0, 4));
  });
});

describe('linesWith', () => {
  it('shows both ends of a long row, because the newest is at one of them', () => {
    const all = Array.from({ length: 30 }, (_, at) => `    link "1.${at}"`);
    const found = linesWith(
      ['row', '  rowheader "Versions [RSS]"', '  cell', ...all],
      ['versions'],
    );
    expect(found).toContain('    link "1.0"');
    expect(found).toContain('    link "1.29"');
    expect(found.length).toBeLessThan(15);
  });
});

describe('startOf', () => {
  const menu = Array.from({ length: 30 }, (_, at) => `  link "Menu ${at}" [e${at}]`);
  const top = ['banner', ...menu, '  search', '    searchbox "Search" [e40]'];
  const box = ['dialog "Cookies"', '  button "No" [e41]'];
  const page = [...top, ...box, 'main', '  # Tea', '  "Green"'];

  it('leaves out the menus above the content when a page does not fit', () => {
    const { text, left_out } = startOf(page, 300);
    expect(text.split('\n')).toEqual([
      'searchbox "Search" [e40]',
      'dialog "Cookies"',
      '  button "No" [e41]',
      '(32 lines of menus above this: look shows them)',
      ...page.slice(-3),
    ]);
    expect(left_out).toBeGreaterThan(500);
  });

  it('leaves out nothing when it fits, or when the page does not say what its main part is', () => {
    expect(startOf(page, 5000)).toEqual({ text: page.join('\n'), left_out: 0 });
    expect(startOf([...top, '"Tea"'], 300).text).toMatch(/^banner\n {2}link "Menu 0"/);
  });
});

describe('compare', () => {
  it('says what is new and gone, and counts repeats', () => {
    expect(compare(['a', '  b', 'b'], ['a', 'b', 'c', 'c'])).toEqual({
      added: ['c', 'c'],
      gone: ['b'],
      now: ['+ c', '+ c'],
    });
  });

  it('does not count focus moving', () => {
    expect(compare(['button "A" [active] [e1]'], ['button "A" [e1]'])).toEqual({
      added: [],
      gone: [],
      now: [],
    });
  });

  it('shows a change with what it belongs to', () => {
    const page = (price: string) => [
      'main',
      '  list',
      '    listitem',
      '      link "Tea pot" [e1]',
      `      ${price}`,
      '    listitem',
      '      link "Tea tin" [e2]',
      '      $9',
      '  Some words at the end',
    ];
    expect(compare(page('$7'), page('$8')).now).toEqual([
      '  listitem',
      '    link "Tea pot" [e1]',
      '+   $8',
    ]);
  });

  it('leaves out links that only go to another address, unless nothing else changed', () => {
    const page = (to: string, more: string[]) => [`link "All" [e1] -> /${to}`, 'main', ...more];
    const after = page('?brand=acme', ['  1 device']);
    expect(compare(page('', ['  9 devices']), after)).toEqual({
      added: ['1 device'],
      gone: ['9 devices'],
      now: ['+ 1 device'],
    });
    expect(compare(page('', []), page('?brand=acme', [])).now).toEqual([
      '+ link "All" [e1] -> /?brand=acme',
    ]);
  });

  it('shows a table that was only sorted, under the names of its columns', () => {
    const [head, ada, bob, cy] = [
      'columns: Name | Age',
      'row: Ada | 3',
      'row: Bob | 2',
      'row: Cy | 1',
    ];
    const [before, after] = [
      ['table', `  ${head}`, `  ${ada}`, `  ${bob}`, `  ${cy}`],
      ['table', `  ${head}`, `  ${cy}`, `  ${bob}`, `  ${ada}`],
    ];
    const { added, gone, now } = compare(before, after);
    expect({ added, gone }).toEqual({ added: [], gone: [] });
    expect(now[0]).toBe(`  ${head}`);
    expect(now.slice(1, 3)).toEqual([`  ${cy}`, `  ${bob}`]);
  });
});

describe('folded', () => {
  it('shortens long lists of options, but keeps the one that is picked', () => {
    const countries = Array.from({ length: 200 }, (_, at) => `  option "Land ${at}"`);
    countries[99] += ' [selected]';
    const lines = folded(['combobox "Country" [e1]', ...countries, 'button "Go" [e2]']);
    expect(lines).toHaveLength(9);
    expect(lines[6]).toBe('  option "Land 99" [selected]');
    expect(lines[7]).toContain('(194 more options');
    expect(folded(countries.slice(0, 12))).toHaveLength(12);
  });
});

describe('cut', () => {
  it('keeps whole lines, and counts what is left out', () => {
    expect(cut(['aaaa', 'bbbb', 'cccc'], 11)).toEqual({ text: 'aaaa\nbbbb', left_out: 5 });
    expect(cut(['aaaa'], 100)).toEqual({ text: 'aaaa', left_out: 0 });
    expect(cut(['x'.repeat(50)], 10).text).toHaveLength(10);
  });
});
