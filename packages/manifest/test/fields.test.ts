import { describe, expect, it } from 'vitest';
import { dataFrom, whereIs, wordsInPiece } from '../src/data.ts';
import { type Path, partsOf, pathOf, pick, textOf, whyMissing } from '../src/fields.ts';

/** Reads the paths the way that a manifest does. */
const paths = (fields: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(fields).map(([name, text]): [string, Path] => {
      const path = pathOf(text);
      if (!path) throw new Error(`${text} is not a path.`);
      return [name, path];
    }),
  );
/** Without what they are: one test of its own is about that. */
const read = (data: unknown, fields: Record<string, string>) => {
  const { kinds: _, ...picked } = pick(data, paths(fields));
  return picked;
};

const shop = {
  count: 2,
  next: null,
  books: [
    { title: 'Good <b>Omens</b>', author: ['Pratchett', 'Gaiman'], price: { net: 9.5 } },
    { title: 'Mort &amp; more', author: ['Pratchett'], price: {} },
  ],
};

/** The value beside "License", in a table of facts. */
const LICENSE: Path = [
  ...['(tr)', { its: ['(th)', 0, '@text'], is: 'License' }],
  ...['(td)', 0, '@text'],
];

describe('a path', () => {
  it.each([
    ['title', ['title']],
    ['a.b-c.d_e', ['a', 'b-c', 'd_e']],
    ['docs[].title', ['docs', true, 'title']],
    ['[].id', [true, 'id']],
    ['[0][-1]', [0, -1]],
    ['docs[:10].title', ['docs', { first: 10 }, 'title']],
    ['..book.title', [{ any: 'book' }, 'title']],
    ['page..book[0]', ['page', { any: 'book' }, 0]],
    ['a.two words.c', ['a', 'two words', 'c']],
    ['["odd.name"].x', ['odd.name', 'x']],
    ['a["b[0]"]', ['a', 'b[0]']],
    ['docs[title=Tea].id', ['docs', { its: ['title'], is: 'Tea' }, 'id']],
    ['[by.name={who}]', [{ its: ['by', 'name'], is: '{who}' }]],
    ['a[b=c=d. e]', ['a', { its: ['b'], is: 'c=d. e' }]],
    ['a[b="c[0]"].d', ['a', { its: ['b'], is: 'c[0]' }, 'd']],
    // A part of a page, by its selector.
    ['(h1)', ['(h1)', 0, '@text']],
    ['(.gem)[]', ['(.gem)', true, '@text']],
    ['(.gem)[](h2 > a)', ['(.gem)', true, '(h2 > a)', 0, '@text']],
    ['(.gem)[](h2 > a)@href', ['(.gem)', true, '(h2 > a)', 0, '@href']],
    ['(.gem)[]@data-id', ['(.gem)', true, '@data-id']],
    ['(.gem)[:10](.tag)[]', ['(.gem)', { first: 10 }, '(.tag)', true, '@text']],
    ['(.gem)[2]@own', ['(.gem)', 2, '@own']],
    ['(tr)[(th)=License](td)', LICENSE],
    ['(a:not([href^="/x"]))', ['(a:not([href^="/x"]))', 0, '@text']],
  ] satisfies [string, Path][])('%s is read, and written the same way', (text, path) => {
    expect(pathOf(text)).toEqual(path);
    expect(textOf(path)).toBe(text);
  });

  it.each([
    ...['', '.', '.a', 'a.', 'a...b', 'a[', 'a[x]', 'a]', 'a[]b', ' a', 'a. b', '[""]'],
    ...['a[=b]', 'a[b=]', 'a[b=""]', 'a[b="c]', 'a[b[0]=c]'],
    ...['a[:]', 'a[:0]', 'a[1:2]'],
    // A selector is for a page, and data has none.
    ...['docs[](h3)', '(h3).title', 'docs[]@x', '(.a', '()', '(h1)(h2'],
  ])('"%s" is not one', (text) => expect(pathOf(text)).toBeUndefined());

  it('can have what it looks for between quotes', () => {
    expect(pathOf('a[b="Tea"].c')).toEqual(pathOf('a[b=Tea].c'));
  });
});

describe('reading data', () => {
  it('takes only the first ones when that is what someone wants', () => {
    const list = { all: [{ a: 1, b: 'x' }, { a: 2 }, { a: 3 }], none: [] };
    const fields = { a: 'all[:2].a', b: 'all[:2].b' };
    expect(read(list, fields)).toEqual({
      ...{ values: {}, missing: {} },
      rows: [
        { a: '1', b: 'x' },
        { a: '2', b: null },
      ],
    });
    expect(partsOf(list, Object.values(paths(fields)))).toEqual({
      all: [{ a: 1, b: 'x' }, { a: 2 }, null],
    });
    expect(read(list, { a: 'all[:9].a' }).rows).toHaveLength(3);
    expect(read(list, { a: 'none[:9].a' })).toEqual({ values: {}, rows: [], missing: {} });
    expect(read(list, { c: 'all[:9].c' }).missing.c).toBe('all[:9] has no c. It has a, b.');
  });

  it('gives values, and a row for each thing in a list', () => {
    const fields = {
      count: 'count',
      first: 'books[0].title',
      last: 'books[-1].title',
      title: 'books[].title',
      author: 'books[].author',
      net: 'books[].price.net',
    };
    expect(read(shop, fields)).toEqual({
      values: { count: '2', first: 'Good Omens', last: 'Mort & more' },
      rows: [
        { title: 'Good Omens', author: 'Pratchett, Gaiman', net: '9.5' },
        { title: 'Mort & more', author: 'Pratchett', net: null },
      ],
      missing: {},
    });
  });

  it('knows what is a number and what is true or false, for a program', () => {
    const data = {
      ...{ count: 2, isOpen: false, name: '12', next: null, long: '12345678901234567890' },
      teas: [
        { price: 4.5, stock: 1, tags: [1] },
        { price: null, stock: 'many', tags: [2, 3] },
      ],
    };
    const fields = {
      ...{ count: 'count', isOpen: 'isOpen', name: 'name', next: 'next', long: 'long' },
      ...{ price: 'teas[].price', stock: 'teas[].stock', tags: 'teas[].tags[]', gone: 'gone' },
      ...{ 'its.price': 'teas[].price', 'its.stock': 'teas[].stock' },
    };
    expect(pick(data, paths(fields)).kinds).toEqual({
      ...{ count: 'number', isOpen: 'boolean', price: 'number', 'its.price': 'number' },
    });
    expect(pick(data, paths({ name: 'name' }))).not.toHaveProperty('kinds');
  });

  it('has a list of each kind when they have names', () => {
    const data = { ...shop, shops: [{ town: 'Bath' }], owner: { name: 'Ada' }, tags: [] };
    const fields = {
      count: 'count',
      'books.title': 'books[].title',
      'books.of': 'count',
      'shops.town': 'shops[].town',
      'owner.name': 'owner.name',
      'tags.name': 'tags[].name',
      'gone.name': 'nowhere.name',
    };
    expect(read(data, fields)).toEqual({
      ...{ values: { count: '2' }, rows: [] },
      lists: {
        books: [
          { title: 'Good Omens', of: '2' },
          { title: 'Mort & more', of: '2' },
        ],
        shops: [{ town: 'Bath' }],
        owner: [{ name: 'Ada' }],
        ...{ tags: [], gone: [] },
      },
      missing: { 'gone.name': expect.stringContaining('nowhere') },
    });
  });

  it('takes a list inside of a list as one value, however it is written', () => {
    const { rows } = read(shop, { title: 'books[].title', author: 'books[].author[]' });
    expect(rows.map(({ author }) => author)).toEqual(['Pratchett, Gaiman', 'Pratchett']);
    // But alone it is a list of its own.
    expect(read(shop, { author: 'books[].author[]' }).rows).toHaveLength(3);
  });

  it('reads lists that lie side by side, side by side', () => {
    const days = { daily: { time: ['Mon', 'Tue', 'Wed'], max: [3, null, 5] } };
    expect(read(days, { day: 'daily.time[]', max: 'daily.max[]' }).rows).toEqual([
      { day: 'Mon', max: '3' },
      { day: 'Tue', max: null },
      { day: 'Wed', max: '5' },
    ]);
  });

  it('finds a name wherever it is, and keeps what belongs together in one row', () => {
    const page = {
      parts: [
        { ad: { text: 'Buy!' } },
        { row: { video: { id: 'a', title: { text: 'One' }, inside: { video: { id: 'no' } } } } },
        { deep: [{ video: { id: 'b' } }] },
      ],
    };
    expect(read(page, { id: '..video.id', title: '..video.title.text' }).rows).toEqual([
      { id: 'a', title: 'One' },
      { id: 'b', title: null },
    ]);
  });

  it('has no row for something else with the same name', () => {
    const page = { player: { film: { title: 'Alien', year: null } }, next: { film: { id: 2 } } };
    expect(read(page, { title: '..film.title', year: '..film.year' }).rows).toEqual([
      { title: 'Alien', year: null },
    ]);
    // Nothing said is not the same as not there.
    expect(read([{ year: null }, {}], { year: '[].year' }).rows).toEqual([{ year: null }]);
  });

  it('says what is there instead of what it did not find', () => {
    const missing = (path: string) => read(shop, { it: path }).missing.it;
    expect(missing('titel')).toBe('The answer has no titel. It has count, next, books[].');
    expect(missing('books.title')).toBe(
      'books is a list. Write books[].title, or books[0].title for the first one.',
    );
    expect(missing('books[].name')).toBe('books[] has no name. It has title, author[], price.');
    expect(missing('books[7].title')).toBe('books has only 2 in it.');
    expect(read({ tags: [] }, { it: 'tags[0].name' }).missing.it).toBe('tags has nothing in it.');
    expect(missing('count[]')).toBe('count is only a number.');
    expect(missing('books[].title.en')).toBe('books[].title is only a text.');
    expect(missing('next.page')).toBe('next is only null.');
    expect(missing('books[0].price')).toBe('books[0].price is more than one value. It has net.');
    expect(missing('books')).toContain('is a list of more than values. Its first one has title');
    expect(missing('..isbn')).toBe('Nothing in the answer is called isbn.');
    expect(read(shop.books, { it: 'title' }).missing.it).toContain('Write [].title, or [0].title');
  });

  it('knows nothing from not there', () => {
    // The data says that there is no next one, and that there are none.
    expect(read(shop, { next: 'next' })).toEqual({ values: { next: null }, rows: [], missing: {} });
    expect(read({ books: [] }, { title: 'books[].title' })).toEqual({
      ...{ values: {}, rows: [], missing: {} },
    });
    // Names that every object has by itself are not in the data.
    expect(read({}, { it: 'constructor.name' }).missing.it).toContain('has no constructor');
    expect(read({}, { it: '..toString' }).missing.it).toContain('Nothing in the answer');
  });
});

describe('the one of a list that says something', () => {
  const list = [
    { id: 1, name: 'Tea', by: { name: 'Ann' } },
    { id: 2, name: 'tea', by: { name: 'Bo' } },
    { id: 3, name: 'Green &amp; <b>mild</b>', by: null, tags: [{ name: 'a', n: 1 }] },
    { id: 4, name: 'Rye', by: { name: 'Bo' } },
    { id: 5, name: 12 },
  ];
  const one = (path: string) => {
    const { values, missing } = read({ list }, { it: path });
    return missing.it ?? values.it;
  };

  it('is found, when there is only one', () => {
    expect(one('list[name=Tea].id')).toBe('1');
    expect(one('list[name=tea].id')).toBe('2');
    expect(one('list[name=RYE].id')).toBe('4');
    expect(one('list[name=Green & mild].id')).toBe('3');
    expect(one('list[name=12].id')).toBe('5');
    expect(one('list[by.name=Ann].name')).toBe('Tea');
    // With other fields, and with a list inside of it.
    const fields = { id: 'list[id=3].id', tag: 'list[id=3].tags[].name', n: 'list[id=3].tags[].n' };
    expect(read({ list }, fields)).toEqual({
      ...{ values: { id: '3' }, rows: [{ tag: 'a', n: '1' }], missing: {} },
    });
  });

  it('is never a guess', () => {
    expect(one('list[name=TEA].id')).toBe(
      '2 in list have the name "TEA", so it could be any of them.',
    );
    expect(one('list[by.name=Bo].id')).toBe(
      '2 in list have the by.name "Bo", so it could be any of them.',
    );
    expect(one('list[name=Te].id')).toBe('None of the 5 in list has the name "Te".');
    expect(one('list[title=Tea].id')).toBe(
      'Nothing in list has a title. The first one has id, name, by.',
    );
    expect(one('list[name=Tea].price')).toBe('list[name=Tea] has no price. It has id, name, by.');
    expect(one('list[0][name=Tea]')).toBe('list[0] is not a list. It has id, name, by.');
    expect(read([], { it: '[name=Tea].id' }).missing.it).toBe('There is nothing in the answer.');
  });

  it('keeps what tells them apart, and nothing else of the others', () => {
    const fields = paths({ id: 'list[name=tea].id', all: 'list[].by.name' });
    const some = partsOf({ list, more: 1 }, Object.values(fields));
    expect(some).toMatchObject({ list: [{ name: 'Tea' }, { id: 2, name: 'tea' }, {}, {}, {}] });
    expect(JSON.stringify(some)).not.toMatch(/"id":[1345]|more/);
    expect(pick(some, fields)).toEqual(pick({ list }, fields));
  });

  it('can not be found by what is hidden', () => {
    const fields = paths({ id: 'list[name=Rye].id', no: 'list[id=4].nose', far: 'lost[a=b].c' });
    const data = { list };
    const why = (seen: unknown) => whyMissing(data, seen, fields);
    const seen = partsOf(data, Object.values(fields));
    const others = {
      no: 'list[id=4] has no nose. It has id, name, by.',
      far: 'The answer has no lost. It has list[].',
    };
    expect(why(seen)).toEqual(others);
    const hidden = list.map(({ id }) => ({ id, name: '[hidden: name]' }));
    const id = 'The name is hidden in list, so nothing can be found by it.';
    expect(why({ list: hidden })).toEqual({ ...others, id });
  });
});

describe('only the parts that are asked for', () => {
  const parts = (data: unknown, ...texts: string[]) =>
    partsOf(data, Object.values(paths(Object.fromEntries(texts.map((one) => [one, one])))));

  it('keeps their shape, so that they read the same', () => {
    const all = { count: 'count', title: 'books[].title', net: 'books[0].price.net' };
    const some = parts(shop, ...Object.values(all));
    expect(some).toEqual({
      count: 2,
      books: [{ title: 'Good <b>Omens</b>', price: { net: 9.5 } }, { title: 'Mort &amp; more' }],
    });
    expect(read(some, all)).toEqual(read(shop, all));
  });

  it('keeps the place of the one that is meant', () => {
    expect(parts(shop, 'books[-1].title')).toEqual({ books: [null, { title: 'Mort &amp; more' }] });
    expect(parts(shop, 'books[1].title')).toEqual({ books: [null, { title: 'Mort &amp; more' }] });
  });

  it('finds what can be anywhere, and leaves out what is on no way there', () => {
    const page = {
      a: { b: [{ video: { id: 1, key: 'x' } }, { key: 'y' }] },
      c: { key: 'z' },
      d: 1,
    };
    expect(parts(page, '..video.id')).toEqual({ a: { b: [{ video: { id: 1 } }, {}] } });
  });
});

describe('data from what a site sends', () => {
  it('is what it says, also with something around it against other sites', () => {
    expect(dataFrom('{"a":1}')).toEqual({ a: 1 });
    expect(dataFrom(`)]}'\n[{"a":1}]`)).toEqual([{ a: 1 }]);
    expect(dataFrom('for (;;);{"a":1}')).toEqual({ a: 1 });
    expect(dataFrom('callback_1({"a":1});')).toEqual({ a: 1 });
    expect(dataFrom('0')).toBe(0);
    for (const none of ['', 'Not found', '{"a":', '<p>Hi</p>', '<script>let a = 1;</script>']) {
      expect(dataFrom(none)).toBeUndefined();
    }
  });

  it('can be in a page, under the name that it has there', () => {
    const page = `<!doctype html>
      <script id="__NEXT_DATA__" type="application/json">{"props":{"name":"Tea"}}</script>
      <script type="application/json" data-target="react-app.embeddedData">{"issues":[1]}</script>
      <script type="application/json">{"first":true}</script>
      <script type="application/json">{"first":false}</script>
      <script>window.__STATE__ = {"text":"a } and a \\" in it"}; start({"other":1});</script>
      <script>var ytData = [1,2];</script>
      <script type="application/ld+json">{"@type":"Product","name":"Green"}</script>
      <script type="application/ld+json">{"@graph":[{"@type":["Person","Thing"],"name":"Ada"},{"no":1}]}</script>
      <script type="application/json" id="broken">{"a":</script>
      <div data-page="{&quot;user&quot;:&quot;A &amp;amp; B&quot;}" data-x='{"y":2}' title="{not data}"></div>`;
    expect(dataFrom(page)).toEqual({
      __NEXT_DATA__: { props: { name: 'Tea' } },
      'react-app-embeddedData': { issues: [1] },
      data: { first: true },
      data2: { first: false },
      __STATE__: { text: 'a } and a " in it' },
      ytData: [1, 2],
      Product: { '@type': 'Product', name: 'Green' },
      Person: { '@type': ['Person', 'Thing'], name: 'Ada' },
      'data-page': { user: 'A &amp; B' },
      'data-x': { y: 2 },
    });
  });
});

describe('the words in a piece of a page', () => {
  it.each([
    ['<tr id="t-61"><td class="error">Tea &amp; <b>Mugs</b>, 12</td></tr>', ['tea', 'mugs']],
    [
      '<?xml version="1.0"?><x><![CDATA[Tag added.]]><y><![CDATA[<i title="No">Tea</i>]]></y></x>',
      [...['tag', 'added', 'tea']],
    ],
    [
      String.raw`$('#list').html("<p class=\"new\">Tea<\/p>\nAdded")`,
      ['list', 'html', 'tea', 'added'],
    ],
    [String.raw`put("\u003cp class='new'\u003eTea tea\u003c/p\u003e")`, ['put', 'tea']],
  ])('finds them in %s', (text, words) => {
    expect(wordsInPiece(text)).toEqual(words);
  });

  it('leaves a whole page alone', () => {
    expect(wordsInPiece('<!DOCTYPE html><p>Tea')).toBeUndefined();
    expect(wordsInPiece('<html lang="en"><p>Tea')).toBeUndefined();
  });
});

describe('where words are in data', () => {
  const places = (data: unknown, text: string) =>
    whereIs(data, text).map(({ path, value, beside }) => [textOf(path), value, beside]);

  it('says the way, and what is next to it', () => {
    expect(places(shop, 'good omens')).toEqual([
      ['books[].title', 'Good Omens', 'title, author[], price'],
    ]);
    expect(places(shop, '9.5')).toEqual([['books[].price.net', '9.5', 'net']]);
    // The way that a page shows a number.
    expect(places({ closed: 18843 }, '18,843')).toEqual([['closed', '18843', 'closed']]);
    expect(places(shop, 'nowhere')).toEqual([]);
    expect(places(shop, ' ')).toEqual([]);
  });

  it('puts what says just that before what has it in a longer text', () => {
    const data = {
      text: 'All about tea',
      name: 'Tea',
      list: [{ name: 'Tea bag' }, { name: 'tea' }],
    };
    expect(places(data, 'tea').map(([way, value]) => [way, value])).toEqual([
      ['name', 'Tea'],
      ['list[].name', 'tea'],
      ['text', 'All about tea'],
    ]);
  });

  it('gives a short way to what lies deep, but only when it leads to the same', () => {
    const deep = (more: object) => ({
      a: {
        b: { c: [{ video: { title: { text: 'One' } } }, { video: { title: { text: 'Two' } } }] },
      },
      ...more,
    });
    expect(places(deep({}), 'two')[0]?.[0]).toBe('..video.title.text');
    const page = { data: { page: { books: [{ id: 'b1' }] }, more: [{ id: 'b2' }] } };
    expect(places(page, 'b1')[0]?.[0]).toBe('..books[].id');
    const other = { video: { title: { text: 'Something else' } } };
    expect(places(deep({ other }), 'two')[0]?.[0]).toBe('..c[].video.title.text');
    expect(places(deep({ other, c: [other] }), 'two')[0]?.[0]).toBe('a.b.c[].video.title.text');
  });
});

describe('reading a page', () => {
  /** What the browser gives for these paths. */
  const page = {
    '(.gem)': [
      { '(h2)': [{ '@text': 'Rails' }], '(a)': [{ '@href': 'https://a.example/rails' }] },
      { '(h2)': [{ '@text': 'Rake' }], '(a)': [], '(.tag)': [] },
    ],
    '(tr)': [
      { '(th)': [{ '@text': 'Owner' }], '(td)': [{ '@text': 'Ada' }] },
      { '(th)': [{ '@text': 'License' }], '(td)': [{ '@text': 'MIT' }] },
    ],
    '(.sold)': [],
  };

  it('has a row for each element, also when one has nothing there', () => {
    expect(read(page, { name: '(.gem)[](h2)', link: '(.gem)[](a)@href' })).toEqual({
      ...{ values: {}, missing: {} },
      rows: [
        { name: 'Rails', link: 'https://a.example/rails' },
        { name: 'Rake', link: null },
      ],
    });
    expect(read(page, { license: '(tr)[(th)=license](td)' }).values).toEqual({ license: 'MIT' });
  });

  it('says so when a part of the page is gone, and never that there is nothing', () => {
    const { missing, rows } = read(page, { name: '(.sold)[](h2)' });
    expect(rows).toEqual([]);
    expect(missing).toEqual({ name: 'Nothing on the page is (.sold).' });
    expect(read({ '(.x)': undefined }, { name: '(.x)' }).missing.name).toContain('(.x)');
    expect(read({ total: 0 }, { name: '(.x)' }).missing).toEqual({
      name: "The answer is data, and not a page, so (.x) can't be there.",
    });
  });
});
