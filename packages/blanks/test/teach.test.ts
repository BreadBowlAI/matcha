import { describe, expect, it } from 'vitest';
import {
  dataPage,
  findAgain,
  isConfirmed,
  newMap,
  type PageKind,
  readBlanks,
  type SiteMap,
  type Told,
  teachData,
  teachIn,
  withoutBlank,
  withPage,
} from '../src/index.ts';
import { pageOf, type Tree } from './setup.ts';

const today = '2026-12-25';
const site = 'https://shop.test';

const product = (id: number, name: string, price: string, seller: string, extra: Tree[] = []) =>
  pageOf(`${site}/p/${id}`, ['nav', ['a.home->/', 'Home'], ['a.cart->/cart', 'Cart']], ...extra, [
    'main#product',
    ['h1.name', name],
    ['p.price', price],
    ['p.seller', 'Sold by ', [`a->/s/${id}`, seller], ', since 2019'],
    ['ul.also', ['li', 'Spoon'], ['li', 'Tray']],
  ]);
const mug = product(1, 'Mug', '$4', 'Ada');
const pot = product(2, 'Tea pot', '$7', 'Bo');
const tin = product(3, 'Tea tin', '$10', 'Cy', [['section.banner', 'Sale until Monday']]);

function learn(...lessons: [ReturnType<typeof pageOf>, Record<string, Told[]>][]) {
  let map: SiteMap = newMap('shop.test');
  let last = {} as ReturnType<typeof teachIn>;
  for (const [page, told] of lessons) {
    last = teachIn(map, page, structuredClone(told), today);
    map = withPage(map, last.kind, last.old);
  }
  return { ...last, map };
}
const read = (page: ReturnType<typeof pageOf>, { blanks }: PageKind, names = Object.keys(blanks)) =>
  readBlanks(page, blanks, names);

describe('learning', () => {
  it('reads other pages like the ones it was shown', () => {
    const { kind } = learn(
      [mug, { name: ['Mug'], price: ['$4'], seller: ['Ada'] }],
      [pot, { name: ['Tea pot'], price: ['$7'], seller: ['Bo'] }],
    );
    expect(kind.address).toBe('/p/{id}');
    expect(kind.blanks.name?.lessons).toBe(2);
    expect(read(tin, kind)).toMatchObject({
      values: { name: 'Tea tin', price: '$10', seller: 'Cy' },
      missing: {},
    });
  });

  it('knows the name of the page in the words around a value', () => {
    const library = (name: string, version: string) =>
      pageOf(
        `https://pub.test/packages/${name}`,
        ['h1', `${name} ${version} `, ['span.copy', `${name}: ^${version} copied`]],
        ['p.about', `${name} was made in 2019`],
      );
    const lessons = [
      [library('http', '1.7.0'), { version: ['1.7.0'] }],
      [library('dio', '5.11.1'), { version: ['5.11.1'] }],
    ] as Parameters<typeof learn>;
    const { kind, map } = learn(...lessons);
    expect(kind.address).toBe('/packages/{id}');
    expect(map.pages).toHaveLength(1);
    expect(read(library('get_it', '9.3.0'), kind).values).toEqual({ version: '9.3.0' });
  });

  it('is not fooled by a word that is only by chance in the address', () => {
    const part = (nth: number, title: string) =>
      pageOf(`https://book.test/part/${nth}`, ['h1', `Part 1 of 9: ${title}`]);
    const { kind } = learn(
      [part(1, 'Tea'), { title: ['Tea'] }],
      [part(2, 'Milk'), { title: ['Milk'] }],
    );
    expect(read(part(3, 'Sugar'), kind).values).toEqual({ title: 'Sugar' });
  });

  it('gets surer with every page, and does not count one page twice', () => {
    const once = learn([mug, { name: ['Mug'] }]).kind;
    expect(isConfirmed(once.blanks.name)).toBe(false);
    const again = learn([mug, { name: ['Mug'] }], [mug, { name: ['Mug'] }]).kind;
    expect(again.blanks.name?.lessons).toBe(1);
    const twice = learn([mug, { name: ['Mug'] }], [pot, { name: ['Tea pot'] }]).kind;
    expect(isConfirmed(twice.blanks.name)).toBe(true);
  });

  describe('when the page says it in more than one place', () => {
    const shelves: Tree = [
      'nav.shelves',
      ...['Top', 'Middle', 'Bottom'].map((one): Tree => [`a#${one}.shelf->/shelves/${one}`, one]),
    ];
    const crate = (id: number, ...inside: Tree[]) =>
      pageOf(`${site}/crates/${id}`, shelves, ['main', ['h1', `Crate ${id}`], ...inside]);
    const on = (shelf: string): Tree => ['p.on', ['b.shelf-name', shelf]];

    it('is not sure after one page, because a menu says the same everywhere', () => {
      const { kind } = learn([crate(1, on('Middle')), { shelf: ['Middle'] }]);
      const { values, missing } = read(crate(2, on('Bottom')), kind);
      expect(values).toEqual({});
      expect(missing.shelf?.toSorted()).toEqual(['Bottom', 'Middle']);
    });

    it('is not sure either when one of the places is not there', () => {
      const { kind } = learn([crate(1, on('Middle')), { shelf: ['Middle'] }]);
      expect(read(crate(2), kind)).toMatchObject({ values: {}, missing: { shelf: ['Middle'] } });
    });

    it('is sure when all of them say the same', () => {
      const { kind } = learn([crate(1, on('Middle')), { shelf: ['Middle'] }]);
      expect(read(crate(2, on('Middle')), kind).values).toEqual({ shelf: 'Middle' });
    });

    it('knows the right place after a page that says something else', () => {
      const lessons = [
        [crate(1, on('Middle')), { shelf: ['Middle'] }],
        [crate(2, on('Bottom')), { shelf: ['Bottom'] }],
      ] as Parameters<typeof learn>;
      const { kind } = learn(...lessons);
      expect(read(crate(3, on('Top')), kind).values).toEqual({ shelf: 'Top' });
      expect(read(crate(4), kind)).toMatchObject({ values: {}, missing: { shelf: [] } });
    });

    it('learns nothing about the place from a page that says the same', () => {
      const lessons = [
        [crate(1, on('Middle')), { shelf: ['Middle'] }],
        [crate(2, on('Middle')), { shelf: ['Middle'] }],
      ] as Parameters<typeof learn>;
      const { kind } = learn(...lessons);
      expect(read(crate(3, on('Top')), kind).values).toEqual({});
    });
  });

  describe('from choices, where one is picked', () => {
    const settings = (id: number, picked: string) =>
      pageOf(
        `${site}/p/${id}`,
        ['h1', 'Settings'],
        [
          `ul.colors filled=${picked}`,
          ...['Auto', 'Light', 'Dark'].map(
            (one): Tree => [`li#${one} choice`, ['span.words', one]],
          ),
        ],
      );

    it('learns which one is picked, and not that the word is there', () => {
      const { kind } = learn([settings(1, 'Dark'), { color: ['Dark'] }]);
      expect(read(settings(2, 'Dark'), kind).values).toEqual({ color: 'Dark' });
      expect(read(settings(2, 'Light'), kind).values).toEqual({ color: 'Light' });
      expect(read(settings(2, 'Auto'), kind).values).toEqual({ color: 'Auto' });
    });

    it.each([
      ['the group', 1],
      ['the one that is picked', 7],
      ['another one', 3],
    ])('understands pointing at %s', (_, piece) => {
      const { kind, learned } = learn([settings(1, 'Dark'), { color: [{ piece }] }]);
      expect(learned).toEqual(['color']);
      expect(read(settings(2, 'Light'), kind).values).toEqual({ color: 'Light' });
    });

    it('takes a part of a choice, whichever one is picked', () => {
      const ship = (id: number, picked: string) =>
        pageOf(`${site}/p/${id}`, [
          `ul.ship filled=${picked}`,
          ['li choice', ['b', 'Slow'], ['i', '$4']],
          ['li choice', ['b', 'Fast'], ['i', '$9']],
        ]);
      const told = { shipping: ['Slow'], fast_cost: ['$9'] };
      const { kind, unpicked } = learn([ship(1, 'Slow_$4'), told]);
      expect(unpicked).toEqual([]);
      const { values } = read(ship(2, 'Fast_$9'), kind);
      expect(values).toEqual({ shipping: 'Fast', fast_cost: '$9' });
    });

    it('says so when another one is picked', () => {
      const { learned, unpicked } = learn([settings(1, 'Dark'), { color: ['Light'] }]);
      expect({ learned, unpicked }).toEqual({ learned: [], unpicked: ['color'] });
    });

    it('sees that two pages are alike when it was pointed at both', () => {
      const [one, two] = ['tea', 'coffee'].map((name) =>
        pageOf(`${site}/wiki/${name}`, ...([['h1', name], ['b.colors filled=Dark']] as Tree[])),
      ) as [ReturnType<typeof pageOf>, ReturnType<typeof pageOf>];
      const { map } = learn([one, { color: [{ piece: 1 }] }], [two, { color: [{ piece: 1 }] }]);
      expect(map.pages.map(({ address }) => address)).toEqual(['/wiki/{id}']);
      expect(isConfirmed(map.pages[0]?.blanks.color)).toBe(true);
    });
  });

  it.each([
    ['/3/library/json.html', '/3/library/csv.html', ['/{id}/library/{id2}']],
    ['/project/mug/', '/project/pot/', ['/project/{id}/']],
    ['/about', '/contact', ['/contact', '/about']],
    ['/shop/mug/size', '/blog/pot/size', ['/blog/pot/size', '/shop/mug/size']],
  ])('sees if %s and %s are pages alike', (one, two, forms) => {
    const page = (path: string) => pageOf(site + path, ['b.theme', 'Auto']);
    const told = { theme: ['Auto'] };
    const { map } = learn([page(one), told], [page(two), told]);
    expect(map.pages.map(({ address }) => address)).toEqual(forms);
  });

  it('forgets a blank completely', () => {
    const { map, kind } = learn([mug, { name: ['Mug'], price: ['$4'] }]);
    const less = withoutBlank(kind, 'price');
    expect(Object.keys(less.blanks)).toEqual(['name']);
    expect(less.examples).toEqual([{ address: '/p/1', values: { name: ['Mug'] } }]);
    const [alone] = learn([pageOf(`${site}/about`, ['h1', 'Us']), { title: ['Us'] }]).map.pages;
    expect(alone && withPage(map, withoutBlank(alone, 'title')).pages).toEqual([kind]);
  });

  it('counts for each blank on how many pages it was shown', () => {
    const { kind } = learn(
      ...[mug, pot].map((page): [typeof page, Record<string, Told[]>] => [
        page,
        { seller: ['Ada', 'Bo'].slice(page === pot ? 1 : 0, page === pot ? 2 : 1) },
      ]),
      [mug, { price: ['$4'] }],
      [pot, { price: ['$7'] }],
    );
    expect(kind.blanks.price?.lessons).toBe(2);
  });

  it('starts over when a new page shows that it was wrong', () => {
    // On the first page the badge happens to say what the price is.
    const { kind } = learn(
      [mug, { price: ['$4'] }],
      [
        pageOf(`${site}/p/9`, ['b.now', '$9'], ['main#product', ['p.price', '$12']]),
        { price: ['$9'] },
      ],
    );
    expect(kind.blanks.price?.lessons).toBe(1);
  });

  it('says a page the way the page does', () => {
    const { kind } = learn([mug, { name: ['mug'] }]);
    expect(kind.examples[0]?.values.name).toEqual(['Mug']);
  });

  it('takes a part out of a sentence, but never out of a word', () => {
    const page = (id: number, count: string) =>
      pageOf(`${site}/q/${id}`, ['p.info', `posted by sam, ${count} answers in 41 minutes`]);
    const { kind } = learn(
      [page(1, '4'), { answers: ['4'] }],
      [page(2, '16'), { answers: ['16'] }],
    );
    expect(read(page(3, '230'), kind).values).toEqual({ answers: '230' });
    expect(learn([page(1, '230'), { answers: ['23'] }]).absent).toEqual(['answers']);
    const crate = pageOf(`${site}/c/1`, ['h1', 'serde ', ['small', 'v1.0.230']]);
    expect(learn([crate, { version: ['1.0.230'] }]).learned).toEqual(['version']);
  });

  it('reads links and switches', () => {
    const page = (id: number, state: string) =>
      pageOf(
        `${site}/w/${id}`,
        [`a.docs->/docs/${id}`, 'Docs'],
        [`button.watch ${state}`, 'Watch'],
      );
    const { kind, learned } = learn([page(1, 'on'), { docs: ['/docs/1'], watched: ['on'] }]);
    expect(learned).toEqual(['docs', 'watched']);
    expect(read(page(2, 'off'), kind).values).toEqual({
      docs: `${site}/docs/2`,
      watched: 'off',
    });
  });

  it('asks which one is meant when several things are on', () => {
    const page = pageOf(`${site}/s`, ['button.a on', 'A'], ['button.b on', 'B']);
    expect(learn([page, { dark: ['on'] }])).toMatchObject({ learned: [], vague: ['dark'] });
    const { kind } = learn([page, { dark: [{ piece: 1 }] }]);
    expect(read(page, kind).values).toEqual({ dark: 'on' });
  });

  it('says it is unsure instead of guessing', () => {
    const { kind } = learn([mug, { name: ['Mug'] }]);
    const blank = kind.blanks.name;
    if (!blank) throw new Error('Not learned.');
    const spots = ['h1.name', 'p.price', 'li'].map((place) => ({ way: 'own' as const, place }));
    const { values, missing } = readBlanks(pot, { name: { ...blank, spots } }, ['name']);
    expect(values).toEqual({});
    expect(missing).toEqual({ name: ['Tea pot', '$7'] });
  });

  it('puts what is in the address into the address', () => {
    const page = pageOf(`${site}/search?q=green+tea&utm_source=mail`, ['h1', 'Results']);
    const { kind, learned } = learn([page, { words: ['green tea'] }]);
    expect(learned).toEqual(['words']);
    expect(kind.address).toBe('/search?q={words}');
  });

  it('sees that two pages are built alike, also without a number in the address', () => {
    const page = (path: string, title: string) =>
      pageOf(`${site}/wiki/${path}`, ['main', ['h1.title', title], ['p', 'Some text']]);
    const { map, kind } = learn(
      [page('Tea', 'About tea'), { title: ['About tea'] }],
      [page('Cup', 'About cups'), { title: ['About cups'] }],
    );
    expect(kind.address).toBe('/wiki/{id}');
    expect(map.pages).toHaveLength(1);
  });
});

describe('lists', () => {
  const list = (q: string, rows: [string, string][]) =>
    pageOf(
      `${site}/find?q=${q}`,
      ['ul.popular', ['li', 'Tray'], ['li', 'Lid']],
      [
        'ul.results',
        ...rows.map(
          ([name, price]): Tree => ['li.result', ['a.name->/x', name], ['i.cost', price]],
        ),
      ],
    );
  const tea = list('tea', [
    ['Tea pot', '$7'],
    ['Tea tin', '$10'],
    ['Tea towel', '$3'],
  ]);

  it('are learned from two rows, with all that is in them', () => {
    const { kind } = learn([
      tea,
      { words: ['tea'], name: ['Tea pot', 'Tea tin'], price: ['$7', '$10'] },
    ]);
    expect(kind.address).toBe('/find?q={words}');
    const cups = list('cup', [['Cup', '$2']]);
    expect(read(cups, kind).rows).toEqual([{ name: 'Cup', price: '$2' }]);
    expect(read(tea, kind).rows).toHaveLength(3);
  });

  it('can miss something in a row', () => {
    const { kind } = learn([tea, { name: ['Tea pot', 'Tea tin'], price: ['$7', '$10'] }]);
    const page = pageOf(`${site}/find?q=x`, [
      'ul.results',
      ['li.result', ['a.name->/x', 'Old cup']],
      ['li.result', ['a.name->/y', 'New cup'], ['i.cost', '$5']],
    ]);
    expect(read(page, kind).rows).toEqual([
      { name: 'Old cup', price: null },
      { name: 'New cup', price: '$5' },
    ]);
  });

  it('keep apart what is in another list', () => {
    const { kind } = learn([tea, { name: ['Tea pot', 'Tea tin'], popular: ['Tray', 'Lid'] }]);
    const { rows, apart } = read(tea, kind);
    expect(rows[0]).toEqual({ name: 'Tea pot' });
    expect(apart).toEqual(['popular']);
  });

  it('can spread one thing over several rows', () => {
    const news = (id: number, ...stories: [string, string?][]) =>
      pageOf(`${site}/news?at=${id}`, [
        'table.news',
        ...stories.flatMap(([title, by]): Tree[] => [
          ['tr.story', ['td', ['a->/x', title]]],
          [
            'tr',
            [
              'td.about',
              ...(by ? ['posted by ', [`a.user->/u/${by}`, by] as Tree] : ['an advert']),
            ],
          ],
          ['tr.space', ['td']],
        ]),
      ]);
    const page = news(1, ['Tea is good', 'ann'], ['Cups', 'bob'], ['Pots', 'cat']);
    const { kind } = learn([
      page,
      { title: ['Tea is good', 'Cups'], by: ['ann', 'bob'], user: ['/u/ann', '/u/bob'] },
    ]);
    const next = news(2, ['Milk', 'dan'], ['We hire'], ['Sugar', 'eve']);
    const rows = [
      { title: 'Milk', by: 'dan' },
      { title: 'We hire', by: null },
      { title: 'Sugar', by: 'eve' },
    ];
    // In whatever order they are asked for.
    expect(read(next, kind, ['title', 'by'])).toMatchObject({ rows, apart: [] });
    expect(read(next, kind, ['by', 'title'])).toMatchObject({ rows, apart: [] });
    expect(read(next, kind, ['user']).rows[1]).toEqual({ user: `${site}/u/eve` });
  });

  it('need two values', () => {
    const { few } = learn([tea, { name: ['Tea pot', 'Tea tin'] }], [tea, { name: ['Nothing'] }]);
    expect(few).toEqual(['name']);
  });
});

describe("the site's own data", () => {
  const data = (id: number, name: string, price: string) =>
    dataPage(`${site}/api/v2/items/${id}?t=${id}99999999999a`, {
      data: { item: { name: `<b>${name}</b>`, offers: [{ price }] }, similar: [{ name: 'Spoon' }] },
    });

  it('has blanks like a page has, at an address that follows from the page', () => {
    const { kind } = learn([mug, { name: ['Mug'], price: ['$4'] }]);
    const first = teachData(
      kind,
      mug,
      { name: ['Mug'], price: ['$4'] },
      today,
      data(1, 'Mug', '$4'),
    );
    expect(first?.address).toBe('/api/v2/items/{id}');
    const next = { ...kind, data: first };
    const told = { name: ['Tea pot'], price: ['$7'] };
    const second = teachData(next, pot, told, today, data(2, 'Tea pot', '$7'));
    expect(isConfirmed(second?.blanks.name)).toBe(true);
    const { values } = readBlanks(data(3, 'Tea tin', '$10'), second?.blanks ?? {}, [
      'name',
      'price',
    ]);
    expect(values).toEqual({ name: 'Tea tin', price: '$10' });
  });

  it('says numbers the way the page does', () => {
    const page = (id: number, sold: string) => pageOf(`${site}/p/${id}`, ['b.sold', sold]);
    const [one, two] = [page(1, '1,234,567'), page(2, '980')];
    const { kind } = learn([one, { sold: ['1,234,567'] }]);
    const reply = (id: number, sold: number) => dataPage(`${site}/api/p/${id}`, { id, sold });
    const first = teachData(kind, one, { sold: ['1,234,567'] }, today, reply(1, 1234567));
    const read = (sold: number) => readBlanks(reply(3, sold), first?.blanks ?? {}, ['sold']).values;
    expect(read(45678)).toEqual({ sold: '45,678' });
    expect(read(12)).toEqual({ sold: '12' });
    const next = { ...kind, data: first };
    const second = teachData(next, two, { sold: ['980'] }, today, reply(2, 980));
    expect(second?.blanks.sold?.lessons).toBe(2);
  });

  it('is left alone when nobody could know its address', () => {
    const { kind } = learn([mug, { name: ['Mug'] }]);
    const other = dataPage(`${site}/api/items/773`, { name: 'Mug' });
    expect(teachData(kind, mug, { name: ['Mug'] }, today, other)).toBeUndefined();
  });
});

describe('a new design', () => {
  const lessons = [
    { page: mug, name: 'Mug', price: '$4' },
    { page: pot, name: 'Tea pot', price: '$7' },
  ];
  const { kind } = learn(
    ...lessons.map(({ page, name, price }): [typeof page, Record<string, Told[]>] => [
      page,
      { name: [name], price: [price] },
    ]),
  );
  const redone = (id: number, name: string, price: string) =>
    pageOf(`${site}/p/${id}`, ['section.top', ['h2.big', name]], ['div.buy', ['b', price]]);
  const pages = (one: ReturnType<typeof pageOf>, two: ReturnType<typeof pageOf>) =>
    [two, one].map((page, index) => {
      const example = kind.examples[index];
      if (!example) throw new Error('No example.');
      return { page, example };
    });

  it('does not stop it: known answers show where everything went', () => {
    const now = redone(3, 'Tea tin', '$10');
    expect(read(now, kind).values).toEqual({});
    const again = findAgain(
      kind,
      ['name', 'price'],
      pages(redone(1, 'Mug', '$4'), redone(2, 'Tea pot', '$7')),
      today,
    );
    expect(again && read(now, again).values).toEqual({ name: 'Tea tin', price: '$10' });
  });

  it('is not believed when only one page agrees', () => {
    const half = pages(redone(1, 'Mug', '$4'), redone(2, 'Sold out', ''));
    expect(findAgain(kind, ['name'], half, today)).toBeUndefined();
  });
});
