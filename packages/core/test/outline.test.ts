import { describe, expect, it } from 'vitest';
import { compare, cut, narrow, tidy } from '../src/index.ts';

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
    expect(page).toContain('generic [e19]: Clickable box');
  });

  it('drops empty boxes and repeated words', () => {
    const page = lines.join('\n');
    expect(page.match(/Home/g)).toHaveLength(1);
    for (const gone of ['rowgroup', 'cursor=pointer', 'e16', '|']) {
      expect(page).not.toContain(gone);
    }
    expect(page.length).toBeLessThan(outline.length / 2);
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
    ).toEqual(['iframe [e1]', '  link "A" [e2] -> b']);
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

  it('never drops a line it does not understand', () => {
    expect(tidy('- something: new\n- ??? odd [ref=e1] line')).toHaveLength(2);
  });
});

describe('narrow', () => {
  const lines = ['list', '  listitem', '    link "Tea" [e1]', '  text "Coffee"', 'button "Go"'];

  it('keeps what matches, and what is around it', () => {
    expect(narrow(lines, { find: 'TEA' })).toEqual(lines.slice(0, 4));
    expect(narrow(lines, { actions: true })).toEqual([lines[2], lines[4]]);
    expect(narrow(lines, { find: 'go', actions: true })).toEqual(['button "Go"']);
    expect(narrow(lines, {})).toEqual(lines);
  });

  it('keeps the buttons that belong to a word', () => {
    const page = ['Color', 'list', '  radio "Light" [e1]', '  radio "Dark" [e2]', 'Size'];
    expect(narrow(page, { find: 'color' })).toEqual(page.slice(0, 4));
  });
});

describe('compare', () => {
  it('says what is new and gone, and counts repeats', () => {
    expect(compare(['a', '  b', 'b'], ['a', 'b', 'c', 'c'])).toEqual({
      added: ['c', 'c'],
      gone: ['b'],
    });
  });

  it('does not count focus moving', () => {
    expect(compare(['button "A" [active] [e1]'], ['button "A" [e1]'])).toEqual({
      added: [],
      gone: [],
    });
  });
});

describe('cut', () => {
  it('keeps whole lines, and counts what is left out', () => {
    expect(cut(['aaaa', 'bbbb', 'cccc'], 11)).toEqual({ text: 'aaaa\nbbbb', left_out: 5 });
    expect(cut(['aaaa'], 100)).toEqual({ text: 'aaaa', left_out: 0 });
    expect(cut(['x'.repeat(50)], 10).text).toHaveLength(10);
  });
});
