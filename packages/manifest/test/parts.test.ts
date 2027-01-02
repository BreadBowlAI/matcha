import { expect, test } from 'vitest';
import { partsIn } from '../src/index.ts';

const url = 'https://shop.test/teas?page=2';
const tea = (id: number, name: string, more = {}) => ({
  '(td.name)': [{ '@text': name, '@called': 'Name' }],
  '(td.name > a)': [{ '@href': `https://shop.test/teas/${id}`, '@in': 'https://shop.test/teas' }],
  ...more,
});

test('says what a page has, and how to ask for it', () => {
  const page = {
    '(tr.tea)': [
      tea(7, 'Green tea', { '(td.price)': [{}, { '@text': '$7' }] }),
      tea(8, 'Black tea', { '(td.price)': [{ '@text': '$8' }], '(b.new)': [{ '@text': 'New' }] }),
      tea(9, 'White tea'),
    ],
    // The same once more, by another name.
    '(td.name)': [{ '@text': 'Green tea' }, { '@text': 'Black tea' }, { '@text': 'White tea' }],
    '(a.tag)': ['bio', 'loose', 'cold'].map((one) => ({
      ...{ '@text': one, '@href': `https://tags.test/${one}` },
    })),
    // How the page is built, and a way to another one.
    '(#page > div)': [{ '(h2)': [{ '@text': 'Menu' }] }, { '(h2)': [{ '@text': 'Teas' }] }],
    '(a.home)': [{ '@text': 'Home', '@href': 'https://shop.test/', '@in': 'https://shop.test/' }],
    '(h1)': [{ '@text': `All of the teas that we have ${'and have '.repeat(9)}` }],
  };
  expect(partsIn(page, url)).toEqual([
    '(tr.tea)[]  3 of them, and in each:',
    '  (td.name)  Green tea  (Name)',
    '  (td.name > a)@href  /teas/7',
    '  (td.price)  $7',
    '(a.tag)[]  3 of them',
    '(a.tag)[]  bio',
    '(a.tag)[]@href  https://tags.test/bio',
    '(h1)  All of the teas that we have and have and have and…',
  ]);
});

test('says what something is called, where a page says that', () => {
  const told = {
    '@ways': [
      { '@way': '(div)[@text=State:](+ div)', '@called': 'State' },
      { '@way': '(a)[@text=Home](+ a)', '@called': 'Home' },
      { '@way': '(tr)[(th)=Origin](td)', '@called': 'Origin' },
    ],
    '(div)': [{ '@text': 'State:', '(+ div)': [{ '@text': 'Sold out' }] }],
    '(a)': [{ '@text': 'Home', '(+ a)': [{ '@text': 'Teas' }] }],
    '(tr)': [{ '(th)': [{ '@text': 'Origin' }], '(td)': [{ '@text': 'Japan' }] }],
  };
  expect(partsIn({ '@told': [told] }, url)).toEqual([
    '(div)[@text=State:](+ div)  Sold out  (State)',
    '(tr)[(th)=Origin](td)  Japan  (Origin)',
  ]);
  expect(partsIn({}, url)).toEqual([]);
});

test('stays short', () => {
  const row = Object.fromEntries(
    Array.from({ length: 30 }, (_, at) => [`(td.a${at})`, [{ '@text': `${at} `.repeat(40) }]]),
  );
  const page = Object.fromEntries(
    Array.from({ length: 9 }, (_, at) => [
      `(tr.b${at})`,
      [row, row, row].map((one) => ({ ...one, [`(i${at})`]: [{ '@text': `i${at}` }] })),
    ]),
  );
  const lines = partsIn(page, url);
  expect(lines.length).toBeGreaterThan(5);
  expect(lines.join('\n').length).toBeLessThan(1_800);
});
