import { describe, expect, it } from 'vitest';
import {
  boxesIn,
  compare,
  cut,
  folded,
  lineOf,
  linesWith,
  mentions,
  narrow,
  startOf,
  tidy,
  withExtras,
  withLines,
  withoutFrames,
} from '../src/index.ts';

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
    expect(link('"#top"')).toBe('link "A" [e1] -> #top');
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

  it('does not say a long title twice, and keeps what else is in the name', () => {
    const title = 'The kettle whistles in C sharp';
    const item = (name: string) => `- listitem "${name}" [ref=e1]:
  - link "${title}" [ref=e2]:
    - /url: /7
  - button "Close it" [ref=e3]`;
    const link = `link "${title}" [e2] -> /7 | button "Close it" [e3]`;
    expect(tidy(item(`${title}. Cancelled.`), 'https://a.test/')).toEqual([
      `listitem "…. Cancelled.": ${link}`,
    ]);
    expect(tidy(item(title), 'https://a.test/')).toEqual([`listitem: ${link}`]);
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

  it('gives a ref only to what can be used', () => {
    const page = `- generic [ref=e1]: Your key
- generic [ref=e2]: tea9aQ81hdk2Lm77xW
- generic [ref=e3] [cursor=pointer]: Copy`;
    expect(tidy(page)).toEqual(['Your key', 'tea9aQ81hdk2Lm77xW', 'generic "Copy" [e3]']);
  });

  it('finds a short word only where a word starts, if it is there', () => {
    const lines = ['Next page', 'one', 'Ages: 3', 'two', 'three', 'four', 'Language'];
    expect(narrow(lines, { find: 'age' })).toEqual(['one', 'Ages: 3', 'two']);
    expect(narrow(lines, { find: 'gua' })).toContain('Language');
  });

  it('names a box to tick once, and leaves out the hidden one behind it', () => {
    const page = `- generic [ref=e1]:
  - checkbox "Linux" [ref=e2]
  - checkbox [aria-hidden] [ref=e3]
  - generic [ref=e4]: Linux
- combobox "Tag" [ref=e5]:
  - generic [ref=e6]: latest`;
    expect(tidy(page)).toEqual(['checkbox "Linux" [e2]', 'combobox "Tag" [e5]: latest']);
  });

  it('names a field once too, and leaves words that say more', () => {
    const page = `
- generic [ref=e1]:
  - generic [ref=e2]: Supplier
  - textbox "Supplier" [ref=e3]
  - generic [ref=e4]: Amount *
  - textbox "Amount" [ref=e5]: "12"
  - generic [ref=e6]: Amount`;
    expect(tidy(page)).toEqual([
      'textbox "Supplier" [e3]',
      'Amount *',
      'textbox "Amount" [e5]: 12',
      'Amount',
    ]);
  });

  it('puts a name and what it is on one line', () => {
    const page = `
- generic [ref=e1]:
  - term [ref=e2]: Reference
  - definition [ref=e3]: "88210"
  - term [ref=e4]: "Paid by:"
  - definition [ref=e5]: Ada
  - definition [ref=e6]:
    - link "Bob" [ref=e7] [cursor=pointer]:
      - /url: /bob
  - generic [ref=e8]:
    - term [ref=e9]: Approved
    - definition [ref=e10]
  - term [ref=e11]: Alone`;
    expect(tidy(page)).toEqual([
      'Reference: 88210',
      'Paid by: Ada | link "Bob" [e7] -> /bob',
      'Approved: -',
      'term: Alone',
    ]);
  });

  it('folds many boxes to tick, but shows those that are on', () => {
    const lines = Array.from({ length: 9 }, (_, at) => [
      `checkbox "Kind ${at}"${at === 7 ? ' [checked]' : ''} [e${at}]`,
      `link "Kind ${at}" [e${at + 20}] -> /kind/${at}`,
    ]).flat();
    expect(folded([...lines, 'Tea pot'])).toEqual([
      'checkbox "Kind 0" [e0]',
      'checkbox "Kind 1" [e1]',
      'checkbox "Kind 2" [e2]',
      'checkbox "Kind 7" [checked] [e7]',
      '(5 more to tick: --find shows them)',
      'Tea pot',
    ]);
    expect(folded(lines.slice(0, 10))).toEqual(lines.slice(0, 10));
  });

  it('writes data as lines, when an address gives that and no page', () => {
    const data = { name: 'redis', pull_count: 12, tags: [{ id: 1 }], about: 'x'.repeat(120) };
    const lines = tidy(`- generic [ref=e2]: ${JSON.stringify(JSON.stringify(data))}`);
    expect(lines).toEqual([
      'name: redis',
      'pull_count: 12',
      'tags: [{"id":1}]',
      `about: ${'x'.repeat(120)}`,
    ]);
    expect(linesWith(lines, ['pull count'])).toEqual(['pull_count: 12']);
    expect(tidy('- generic [ref=e2]: "{not data"')).toEqual(['{not data']);
  });

  it('knows a word with and without its last s', () => {
    expect(mentions('Star this 10K+', 'stars')).toBe(true);
    expect(mentions('Start here', 'stars')).toBe(false);
    expect(mentions('"pull_count": 3', 'pull count')).toBe(true);
    expect(linesWith(['one', 'two', 'Star this 10K+', 'Start here'], ['stars'])).toEqual([
      'Star this 10K+',
    ]);
  });

  it('puts an open box before everything else', () => {
    const page = `
- main [ref=e1]:
  - text: 'dialog [ref=e9]'
  - 'dialog "Old: one" [ref=e2]':
    - button "Close" [ref=e3]
  - generic [ref=e4]:
    - alertdialog "Say \\"yes\\"?" [active] [ref=e5]:
      - button "Yes" [ref=e6]
- iframe [ref=e7]:
  - dialog [ref=f1e2]: Inside`;
    expect(boxesIn(page)).toEqual(['e2', 'e5']);
    const lines = tidy(page, undefined, { first: 'e5' });
    expect(lines.slice(0, 3)).toEqual([
      'alertdialog "Say \\"yes\\"?" [active]',
      '  button "Yes" [e6]',
      'main',
    ]);
    expect(lines.filter((line) => line.includes('Yes'))).toHaveLength(1);
    expect(tidy(page, undefined, { first: 'e99' })).toEqual(tidy(page));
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

describe('withExtras', () => {
  const form = `- text: Resume
- button "Resume" [ref=e2] [cursor=pointer]
- button "Resume builder" [ref=e3]
- 'button "Photos: two" [ref=e4]'`;

  it('says which button takes files, and what it holds', () => {
    const fields = [
      { name: 'Resume', mark: 'takes a file', text: 'cv: "new".pdf' },
      { name: 'Photos: two', mark: 'takes files', text: '' },
    ];
    const lines = tidy(withExtras(form, 'button', fields, { isWhole: true })).join('\n');
    expect(lines).toContain('button "Resume" [takes a file] [e2]: cv: "new".pdf');
    expect(lines).toContain('button "Resume builder" [e3]');
    expect(lines).toContain('button "Photos: two" [takes files] [e4]');
  });

  it('says nothing rather than something wrong', () => {
    const same = { name: 'Resume', mark: 'takes a file' };
    expect(withExtras(form, 'button', [same, same], { isWhole: true })).toBe(form);
    expect(withExtras(form, 'button', [{ name: 'Letter', mark: 'takes a file' }])).toBe(form);
  });
});

describe('withoutFrames', () => {
  const page = `- heading "Shop" [ref=e1]
- iframe [ref=e2]:
  - heading "Bank" [ref=f1e1]
  - iframe [ref=f1e2]:
    - button "Shop again" [ref=f2e1]
- iframe [ref=e3]:
  - text: "a text with no ref"
- 'iframe "Help: here" [ref=e4]':
  - button "Ask" [ref=f3e1]
  - text: "[ref=f1e9]"
- button "Pay" [ref=e5]`;

  it('takes out the pages of others, and all that is in them', () => {
    expect(withoutFrames(page, (frame) => frame === 'f1')).toBe(`- heading "Shop" [ref=e1]
- iframe [ref=e2]:
- iframe [ref=e3]:
- 'iframe "Help: here" [ref=e4]':
  - button "Ask" [ref=f3e1]
- button "Pay" [ref=e5]`);
    const rest = withoutFrames(page, (frame) => frame !== 'f3');
    expect(rest).toContain('"Ask"');
    expect(rest).not.toMatch(/Bank|Shop again/);
  });

  it('is not led astray by a page that writes a ref itself', () => {
    const led = (first: string) => `- iframe [ref=e2]:
  - text: "[ref=f3e1]"
  - ${first}
  - text: Balance 5,300
- iframe [ref=e3]:
  - heading "Ours" [ref=f3e1]`;
    for (const first of ['heading "[ref=f3e1]" [ref=f1e1]', 'link / [ref=f3e1] / [ref=f1e1]']) {
      const left = withoutFrames(led(first), (frame) => frame !== 'f3');
      expect(left).toBe('- iframe [ref=e2]:\n- iframe [ref=e3]:\n  - heading "Ours" [ref=f3e1]');
    }
  });
});

describe('withLines', () => {
  const python = 'def f(x):\n    if x:\n        return "a: b"\n\n    return 2\n';
  const page = `- heading "How to" [level=1] [ref=e2]
- 'code [ref=e5]': "def f(x): if x: return \\"a: b\\" return 2"
- paragraph [ref=e6]: Then f(1).`;

  it('shows the spaces around what is in a field, which nobody would see', () => {
    const page = '- textbox "Note" [ref=e1]: one two\n- textbox "Name" [ref=e2]: Ada';
    const texts = [{ text: ' one two  ', isField: true }];
    expect(tidy(withLines(page, texts))).toEqual([
      'textbox "Note" [e1]: ␣one two␣␣',
      'textbox "Name" [e2]: Ada',
    ]);
  });

  it('puts what someone wrote where it belongs, when the outline left it out', () => {
    const page = `- textbox "Text" [ref=f1e3]:
  - strong [ref=f1e4]: green
  - link "tea" [ref=f1e5] [cursor=pointer]:
    - /url: /tea
- textbox "Name" [ref=e2]`;
    const texts = [
      { text: 'Buy green tea', isField: true, ref: 'f1e3' },
      { text: 'Ada', isField: true, ref: 'e2' },
    ];
    expect(tidy(withLines(page, texts)).join('\n')).toMatch(
      /^textbox "Text" \[f1e3\]: Buy green tea.*link "tea" \[f1e5\] -> \/tea\ntextbox "Name" \[e2\]: Ada$/s,
    );
  });

  it('gives code its lines and its spaces back', () => {
    expect(tidy(withLines(page, [{ text: python, isField: false }]))).toEqual([
      ...['# How to', '```', 'def f(x):', '    if x:', '        return "a: b"', '', '    return 2'],
      ...['```', 'Then f(1).'],
    ]);
  });

  it('changes nothing that is not the same to the last sign', () => {
    for (const text of ['def f(x):\n  if x: return 1', 'f\n1', '', ' \n ']) {
      expect(withLines(page, [{ text, isField: false }])).toBe(page);
    }
    expect(withLines(page, [{ text: python, isField: true }])).toBe(page);
    const link = '- link "a b" [ref=e1] [cursor=pointer]:\n  - /url: /a';
    expect(withLines(link, [{ text: 'a\nb', isField: false }])).toBe(link);
  });

  it('keeps what can be pressed in it, and the order of two that say the same', () => {
    const outline = `- list [ref=e1]:
  - listitem [ref=e2]:
    - text: "Run:"
    - generic [ref=e3]: a b
  - listitem [ref=e4]:
    - generic [ref=e5]:
      - generic [ref=e6]: const a =
      - link "1" [ref=e7] [cursor=pointer]:
        - /url: /a
      - text: ;b
  - listitem [ref=e8]: a b`;
    const texts = ['a\nb', 'const a = 1;\n  b', 'a\n  b'];
    expect(
      tidy(
        withLines(
          outline,
          texts.map((text) => ({ text, isField: false })),
        ),
      ),
    ).toEqual([
      ...['list', '  listitem', '    Run:', '    ```', '    a', '    b', '    ```'],
      ...['  ```', '  const a = 1;', '    b', '  ```', '  link "1" [e7] -> /a'],
      ...['  listitem', '    ```', '    a', '      b', '    ```'],
    ]);
  });

  it('says where lines end in a field, and in the cells of a table', () => {
    const outline = `- textbox "Note" [ref=e1]: a b
- table [ref=e2]:
  - row "1 a b" [ref=e3]:
    - cell "1" [ref=e4]
    - cell "a b" [ref=e5]`;
    const texts = [
      { text: 'a\n\n  b', isField: true },
      { text: 'a\nb', isField: false },
    ];
    expect(tidy(withLines(outline, texts))).toEqual([
      'textbox "Note" [e1]: a ⏎  ⏎   b',
      ...['row', '  1', '  ```', '  a', '  b', '  ```'],
    ]);
  });

  it('shows a file with only text as it is, and data as data', () => {
    const file = '- generic [active] [ref=e1]: "User-agent: * Disallow: /a"';
    const text = 'User-agent: *\n  Disallow: /a\n';
    expect(tidy(withLines(file, [{ text, isField: false }]))).toEqual([
      'User-agent: *',
      '  Disallow: /a',
    ]);
    const data = `- generic [ref=e1]: "{ \\"a\\": \\"b c\\" }"`;
    expect(tidy(withLines(data, [{ text: '{\n  "a": "b  c"\n}', isField: false }]))).toEqual([
      '{"a":"b  c"}',
    ]);
  });
});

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

  it('say what they are sorted by', () => {
    const outline = `- table [ref=e1]:
  - row [ref=e2]:
    - columnheader "Name" [ref=e3]
    - columnheader "Age" [ref=e4]
- table [ref=e5]:
  - row [ref=e6]:
    - columnheader "Name" [ref=e7]
    - 'columnheader "Age: press to sort" [ref=e8]':
      - 'button "Age: press to sort" [ref=e9]'`;
    const heads = [{ name: 'Name' }, { name: 'Age' }, { name: 'Name' }];
    const age = { name: ' Age ', mark: 'descending' };
    expect(tidy(withExtras(outline, 'columnheader', [...heads, age]))).toEqual([
      'columns: Name | Age',
      'columns: Name | button "Age: press to sort" [e9] [descending]',
    ]);
    // Which "Age" is it? Better to say nothing.
    expect(withExtras(outline, 'columnheader', [age])).toBe(outline);
    const first = { name: 'Age', mark: 'ascending' };
    const lines = tidy(
      withExtras(outline, 'columnheader', [
        { name: 'Name' },
        first,
        { name: 'Name' },
        { name: 'Age' },
      ]),
    );
    expect(lines[0]).toBe('columns: Name | Age [ascending]');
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

  it.each(['(', '[', '(a [b '])('is not kept busy by a page full of %j', (part) => {
    const started = performance.now();
    linesWith([`price ${part.repeat(300_000)}`, 'price: 7'], ['price']);
    expect(performance.now() - started).toBeLessThan(1500);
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
