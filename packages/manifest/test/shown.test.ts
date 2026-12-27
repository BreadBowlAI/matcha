import { describe, expect, it } from 'vitest';
import { textOf } from '../src/fields.ts';
import { type Beside, shownIn } from '../src/shown.ts';
import { PageWords } from '../src/words.ts';

const now = Date.parse('2026-12-27T12:00:00Z');
const see = (data: unknown, lines: string[], beside?: Beside, url = 'https://shop.example/') => {
  const shown = shownIn(data, new PageWords(lines, { url, now }), beside);
  if (!shown) return undefined;
  const fields = Object.entries(shown.fields).map(([name, path]) => [name, textOf(path)]);
  return { ...shown, fields: Object.fromEntries(fields) };
};

const teas = [
  { id: 'gyokuro', title: 'Gyokuro', sold: 18843, added: '2026-12-24T14:51:11.000Z', v: 'q-9' },
  { id: 'sencha', title: 'Sencha', sold: 1204, added: '2026-10-03T14:51:11.000Z', v: 'q-7' },
  { id: 'hojicha', title: 'Hojicha', sold: 77, added: '2025-01-01T14:51:11.000Z', v: 'q-3' },
];
/** The way that a page says them. */
const lines = [
  'link "Home" -> /',
  '41 teas',
  ...['link "Gyokuro" -> /teas/gyokuro', '18.8k sold, 3 days ago'],
  ...['link "Sencha" -> /teas/sencha', '1,204 sold, Oct 3, 2026'],
  ...['link "Hojicha" -> /teas/hojicha', '77 sold, Jan 1, 2025'],
];

describe('what a page shows of some data', () => {
  it('is the list on it, with the parts of a row that are there', () => {
    const shown = see({ data: { hits: teas, total: 41, took: 3 } }, lines);
    expect(shown?.fields).toEqual({
      // What the link of a row leads to is what the next question needs.
      id: 'data.hits[].id',
      title: 'data.hits[].title',
      sold: 'data.hits[].sold',
      added: 'data.hits[].added',
      total: 'data.total',
    });
    expect(shown?.others).toContain('v');
  });

  it('has the id that the link of each row leads to', () => {
    const books = teas.map((one, at) => ({ ...one, id: `b-${at}00` }));
    const linked = lines.map((line) =>
      line.replace(/\/teas\/(\w+)/, (_, id) => `/b/b-${teas.findIndex((one) => one.id === id)}00`),
    );
    expect(see({ books }, linked)?.fields).toMatchObject({ id: 'books[].id' });
  });

  it('is nothing when the page is about something else', () => {
    expect(see({ hits: teas }, ['Nothing here', 'link "Home" -> /'])).toBeUndefined();
    expect(see('Gyokuro', lines)).toBeUndefined();
    expect(see({ hits: [] }, lines)).toBeUndefined();
  });

  it('leaves out what is there for any question', () => {
    const menu = teas.map(({ title }) => ({ title }));
    expect(see({ menu }, lines, { other: { menu } })).toBeUndefined();
    const found = [{ name: 'Paper filter for tea' }, { name: 'Tin box for tea' }];
    const shop = ['Results for tea', 'Paper filter for tea', 'Tin box for tea', ...lines];
    const data = { menu, found, says: 'Results for tea' };
    const other = { menu, found: [], says: 'Results for coffee' };
    const beside = { other, asked: ['tea'], instead: ['coffee'] };
    expect(see(data, shop, beside)?.fields).toEqual({ name: 'found[].name' });
  });

  it('has all kinds of things that one question found, in the order of the page', () => {
    const about = 'A tea from the hills in the south, for the afternoon';
    const found = teas.map(({ title }) => ({ title, about: `${about}, like ${title}` }));
    const people = [
      { name: 'Ada of the teas', town: 'Kaga' },
      { name: 'Bo from the hills', town: 'Uji' },
    ];
    const data = {
      ...{ people, teas: found, teasTotal: 1412, peopleTotal: 230 },
      // The best ones a second time, a filter, and one that the page only shows a little of by chance.
      ...{ best: found.slice(0, 2), kinds: [{ kind: 'Green' }, { kind: 'Black' }] },
      towns: [
        'Kaga',
        'Uji',
        'Bath',
        'Rome',
        'Oslo',
        'Bonn',
        'Reykjavik',
        'Copenhagen',
        'Valparaiso',
      ].map((town) => ({ town })),
    };
    const page = [
      ...[
        'Only: Green, Black',
        '230 people',
        'Ada of the teas',
        'Kaga',
        'Bo from the hills',
        'Uji',
      ],
      ...['1,412 teas', ...found.flatMap((one) => [one.title, one.about])],
    ];
    const beside = { other: { teas: [], people: [] } };
    expect(see(data, page, beside)?.fields).toEqual({
      ...{ teasTotal: 'teasTotal', peopleTotal: 'peopleTotal' },
      ...{ 'people.name': 'people[].name', 'people.town': 'people[].town' },
      ...{ 'teas.title': 'teas[].title', 'teas.about': 'teas[].about' },
    });
    expect(Object.keys(see(data, page, beside)?.fields ?? {}).slice(-4)).toEqual([
      ...['people.name', 'people.town', 'teas.title', 'teas.about'],
    ]);
    // Without another answer nobody can tell them from a menu.
    expect(Object.keys(see(data, page)?.fields ?? {}).join()).not.toContain('.');
  });

  it('finds a list by what is around it, and not by which block it is in', () => {
    const block = { found: { items: teas.map(({ title, sold }) => ({ title, sold })) } };
    const blocks = [block, { more: { items: [{ next: 'q-18' }] } }];
    const fields = { title: 'blocks[].found.items[].title', sold: 'blocks[].found.items[].sold' };
    expect(see({ blocks }, lines)?.fields).toEqual(fields);
    // Here another block has a list like that too, and it is about something else.
    const other = { found: { items: [{ title: 'Something else', sold: 1 }] } };
    expect(see({ blocks: [block, other] }, lines)?.fields).toMatchObject({
      title: 'blocks[0].found.items[].title',
    });
  });

  it('takes the best of two that say the same, and no highlighted one', () => {
    const hits = teas.map(({ title }) => ({
      ...{ title, _highlight: { title: { value: `<em>${title}</em>` } } },
    }));
    expect(see({ hits }, lines)?.fields).toEqual({ title: 'hits[].title' });
  });

  it('is what covers most of the page, and not a menu in a corner', () => {
    const kinds = ['Green', 'Black', 'White', 'Yellow', 'Dark'].map((kind, at) => ({
      ...{ kind, count: 40 + at, code: `k-${at}` },
    }));
    const found = teas.map(({ title }) => ({
      about: `${title}, which we got last week from a farm`,
    }));
    const shop = [
      ...kinds.map(({ kind, count }) => `${kind} ${count}`),
      ...found.map(({ about }) => `${about} ${'and more about how it was grown there '.repeat(6)}`),
    ];
    expect(see({ kinds, found }, shop)?.fields).toEqual({ about: 'found[].about' });
    // By itself it is all that there is.
    expect(see({ kinds }, shop.slice(0, 5))?.fields).toMatchObject({ kind: 'kinds[].kind' });
  });

  it('is what is in the box that lies over the page, however much there is behind it', () => {
    const news = [1, 2, 3, 4].map((at) => ({
      ...{ head: `News of day ${at} from the tea house`, by: `Ada the ${at}th`, at: `Room ${at}` },
    }));
    const page = [
      ...['# Tea house', ...news.flatMap((one) => Object.values(one))],
      ...Array.from({ length: 40 }, (_, at) => `  text "Story ${at} goes on and on about tea"`),
    ];
    const box = ['dialog "Search"', ...lines.slice(2).map((line) => `  ${line}`)];
    expect(see({ news, teas }, [...page, ...box])?.fields).toMatchObject({ title: 'teas[].title' });
    const flat = lines.slice(2);
    expect(see({ news, teas }, [...page, ...flat])?.fields).not.toHaveProperty('title');
  });

  it('takes the words themselves, and not what says all of them for those who can not see', () => {
    const videos = teas.map(({ title }, at) => ({
      title: {
        runs: [{ text: `${title} for all` }],
        accessibility: { label: `${title} for all ${at + 4} minutes` },
      },
      length: `${at + 4} minutes`,
    }));
    const said = videos.flatMap((_, at) => [`${teas[at]?.title} for all ${at + 4} minutes`]);
    expect(see({ videos }, said)?.fields).toEqual({
      ...{ title: 'videos[].title.runs[].text', length: 'videos[].length' },
    });
    // When nothing else is there, then that.
    const only = videos.map(({ title: { accessibility } }) => ({ accessibility }));
    expect(see({ only }, said)?.fields).toEqual({ only: 'only[].accessibility.label' });
  });

  it('starts a row where something is said that no other row says', () => {
    const packages = ['a.example/yaml', 'b.example/yaml', 'c.example/yaml'].map((path, at) => ({
      ...{ name: 'yaml', path, version: `v1.${at}.7`, about: `Number ${at} reads it` },
    }));
    const said = packages.flatMap(({ path, version, about }) => [
      `link "yaml" -> https://${path}`,
      ...[path, about, version],
    ]);
    expect(see({ packages }, said)?.fields).toEqual({
      ...{ path: 'packages[].path', about: 'packages[].about', version: 'packages[].version' },
    });
  });
});

describe('what a page about one thing shows', () => {
  const url = 'https://shop.example/teas/gyokuro';
  const tea = { name: 'Gyokuro', region: 'Uji, Kyoto', harvest: 'First flush', self: url };
  const data = {
    tea,
    root: 'https://shop.example/',
    reviews: teas.map(({ title }) => ({ title })),
  };
  const asked = ['gyokuro'];
  const page = ['# Gyokuro', 'Uji, Kyoto', 'First flush', 'link "x" -> /', `link "y" -> ${url}`];

  const one = { asked, isOne: true };

  it('is its facts, and the list beside them', () => {
    const facts = { region: 'tea.region', harvest: 'tea.harvest' };
    expect(see(data, page, one, url)?.fields).toEqual(facts);
    const shown = see(data, [...page, 'Sencha', 'Hojicha', 'Gyokuro', ...lines], one, url);
    expect(shown?.fields).toEqual({ ...facts, title: 'reviews[].title' });
  });

  /** A page as the browser reads it. */
  const written = {
    '(table > tr)': [
      { '(th)': [{ '@text': 'Region' }], '(td)': [{ '@text': 'Uji, Kyoto' }] },
      { '(th)': [{ '@text': 'Harvest:' }], '(td)': [{ '@text': 'First flush' }] },
    ],
    '(p.foot)': [{ '@text': 'Our shop is open all day' }],
  };
  const all = [...page, 'Region', 'Harvest', 'Our shop is open all day'];

  it('begins with what comes after the title of the page', () => {
    const data = { ask: 'Sign in to buy', tea: { region: 'Shizuoka', maker: 'Ada Tea' } };
    const more = Object.fromEntries(
      Array.from({ length: 11 }, (_, at) => [`m${at}`, `Menu ${at}00`]),
    );
    const page = [
      'Sign in to buy',
      ...Object.values(more),
      '# Sencha',
      'From Shizuoka',
      'By Ada Tea',
    ];
    const shown = see({ ...more, ...data }, page, one, url);
    expect(Object.keys(shown?.fields ?? {}).slice(0, 3)).toEqual(['region', 'maker', 'ask']);
  });

  it('calls it what the site does, and not how it is written down there', () => {
    const tea = {
      title: { runs: [{ text: 'Sencha of summer' }] },
      views: { accessibility: { label: '1,204 views' }, simpleText: '1.2K' },
      price: { value: 24.5 },
    };
    const page = ['# Sencha of summer', '1.2K', '1,204 views', '€ 24.5'];
    expect(see({ tea }, page, one, url)?.fields).toMatchObject({
      ...{ title: '..title.runs[0].text', price: 'tea.price.value' },
      views: 'tea.views.simpleText',
    });
  });

  it('has a short fact when the page says its name too, and a list of words is no fact', () => {
    const tea = { license: 'MIT', stock: 4, rank: 7, code: 'ABC', needs: ['Hot water'] };
    const page = ['# Sencha', 'License: MIT', 'Stock 4', '7 ABC', 'Needs', 'Hot water'];
    expect(see({ tea }, page, one, url)?.fields).toEqual({
      ...{ license: 'tea.license', stock: 'tea.stock' },
    });
  });

  it('takes no blocks of all kinds for a list', () => {
    const blocks = [
      { info: { title: 'Sencha', from: 'Shizuoka' } },
      { maker: { name: 'Ada Tea', since: 'A long time ago' } },
      { others: { hint: 'You may like these', more: 'All our teas' } },
      { shop: { open: 'From nine to five', at: 'Mill Lane' } },
    ];
    const page = [
      '# Sencha',
      ...blocks.flatMap((block) => Object.values(Object.values(block)[0] as object) as string[]),
    ];
    const fields: string[] = Object.values(see({ blocks }, page, one, url)?.fields ?? {});
    expect(fields).toContain('..info.from');
    expect(fields.filter((path) => path.includes('[]'))).toEqual([]);
  });

  it('has the names that a table gives', () => {
    const other = { '(p.foot)': written['(p.foot)'] };
    expect(see(written, all, { asked, isOne: true, other }, url)?.fields).toEqual({
      region: '(table > tr)[(th)=Region](td)',
      harvest: '(table > tr)[(th)=Harvest:](td)',
    });
  });

  it('is nothing for a written page when there is no other one to compare it with', () => {
    expect(see(written, all, { asked, isOne: true, other: undefined }, url)).toBeUndefined();
  });

  it('is nothing when nobody could give its parts a name', () => {
    const rows = teas.map(({ title }, at) => ({
      '(> p:nth-child(1))': [{ '@text': `${title} is one of them` }],
      '(> p:nth-child(2))': [{ '@text': `and more words, ${title}, ${at}` }],
      '(> p:nth-child(3))': [{ '@text': `the end of ${title}` }],
    }));
    const said = rows.flatMap((row) => Object.values(row).map(([one]) => one?.['@text'] ?? ''));
    const beside = { asked, isOne: true, other: {} };
    expect(see({ '(div.text)': rows }, said, beside, url)).toBeUndefined();
  });
});
