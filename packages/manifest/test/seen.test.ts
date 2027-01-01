import { describe, expect, it } from 'vitest';
import { pick, textOf } from '../src/fields.ts';
import { seenIn } from '../src/seen.ts';
import type { Beside } from '../src/shown.ts';
import { PageWords } from '../src/words.ts';

const now = Date.parse('2026-12-27T12:00:00Z');
const page = new PageWords([], { url: 'https://shop.example/teas/sencha', now });
const see = (data: unknown, seen: Record<string, string>, beside?: Beside) => {
  const shown = seenIn(data, page, seen, beside);
  if (!shown) return undefined;
  const fields = Object.entries(shown.fields).map(([name, path]) => [name, textOf(path)]);
  const { values, rows } = pick(data, shown.fields);
  return { ...shown, fields: Object.fromEntries(fields), values, rows };
};

const teas = [
  { id: 1, names: [{ text: 'Gyokuro' }], price: { amount: 24.5 }, at: '/teas/gyokuro' },
  { id: 2, names: [{ text: 'Sencha' }], price: { amount: 9 }, at: '/teas/sencha' },
  { id: 3, names: [{ text: 'Hojicha' }], price: { amount: 7.25 }, at: '/teas/hojicha' },
];

describe('where some data says what someone saw', () => {
  it('finds it the way that a page writes it', () => {
    const shop = { stars: 71285, sold: 1204, at: '2026-12-24T14:51:11Z', by: 'Ada Tea &amp; Co' };
    const seen = { liked: '71.3k', sold: '1,204', since: '3 days ago', maker: 'Ada Tea & Co' };
    expect(see({ shop }, seen)).toMatchObject({
      fields: { liked: 'shop.stars', sold: 'shop.sold', since: 'shop.at', maker: 'shop.by' },
      values: { liked: '71285', sold: '1204' },
      missing: [],
    });
  });

  it('takes what the page says, and not how its address writes that', () => {
    const data = { tea_name: 'flat-tea-pot-4', title: 'Flat tea pot 4' };
    expect(see(data, { name: 'Flat tea pot 4' })?.fields).toEqual({
      name: 'title',
    });
    // When nothing else says it, that is still what was meant.
    const only = { state: 'in_progress' };
    expect(see(only, { state: 'In progress' })?.fields).toEqual({
      state: 'state',
    });
  });

  it('takes all of a list when it is one of many', () => {
    const shown = see(
      { found: { teas }, took: 9 },
      { name: 'Sencha', price: '9', link: '/teas/sencha' },
    );
    expect(shown?.fields).toEqual({
      name: 'found.teas[].names[].text',
      price: 'found.teas[].price.amount',
      link: 'found.teas[].at',
    });
    expect(shown?.rows[2]).toEqual({ name: 'Hojicha', price: '7.25', link: '/teas/hojicha' });
    expect(shown?.others).toContain('found.teas[].id');
    // Names that are lists of one are no rows of their own.
    expect(see({ teas }, { name: 'Sencha' })?.fields).toEqual({ name: 'teas[].names[0].text' });
  });

  it('knows a fact from a list beside it', () => {
    const data = { total: 41, teas };
    expect(see(data, { count: '41', name: 'Hojicha', price: '7.25' })?.fields).toEqual({
      ...{ count: 'total', name: 'teas[].names[].text', price: 'teas[].price.amount' },
    });
    // The page is about this one, and it is in the list of all too.
    const one = {
      tea: { name: 'Sencha', price: 9 },
      teas: teas.map(({ id }) => ({ id, name: 'Sencha' })),
    };
    expect(see(one, { name: 'Sencha', price: '9' }, { isOne: true })?.fields).toEqual({
      ...{ name: 'tea.name', price: 'tea.price' },
    });
  });

  it('knows what is in a block by a name that no other one has', () => {
    const blocks = [
      { menu: { items: [{ text: 'Home' }, { text: 'Cart' }] } },
      { teaInfo: { title: { text: 'Sencha' } } },
      { maker: { shop: { text: 'Ada Tea' } } },
    ];
    const shown = see({ page: { blocks } }, { title: 'Sencha', maker: 'Ada Tea' }, { isOne: true });
    expect(shown?.fields).toEqual({
      ...{ title: '..teaInfo.title.text', maker: '..maker.shop.text' },
    });
    // They are about two things, and no row of a list.
    expect(shown?.values).toEqual({ title: 'Sencha', maker: 'Ada Tea' });
  });

  it('never puts together what two rows say', () => {
    const block = (its: unknown[]) => ({ panel: { items: its } });
    const about = [{ head: { title: 'Sencha' } }, { maker: { by: 'Ada Tea' } }, { note: 'Green' }];
    const data = { panels: [block([{ note: 'Ads' }]), block(about), block([{ note: 'More' }])] };
    const shown = see(data, { name: 'Sencha', maker: 'Ada Tea' });
    expect(shown).toMatchObject({ values: { name: 'Sencha', maker: 'Ada Tea' }, rows: [] });
    // Two of them are on one row, and the third one is somewhere else.
    const sold = block([{ head: { title: 'Sencha' } }, { by: 'Ada Tea', sold: '1.8K' }]);
    const more = see(
      { tea: { title: 'Sencha' }, panels: [block([{ note: 'Ads' }]), sold] },
      { name: 'Sencha', maker: 'Ada Tea', sold: '1.8K' },
    );
    expect(more?.missing).toEqual([]);
    expect({ ...more?.values, ...more?.rows[0] }).toEqual({
      ...{ name: 'Sencha', maker: 'Ada Tea', sold: '1.8K' },
    });
  });

  it('takes the one that is called the same, and data before what is written', () => {
    const data = {
      '(p.price)': [{ '@text': '9' }],
      tea: { inStock: 9, unitPrice: 9, rank: 9 },
    };
    expect(see(data, { price: '9' })?.fields).toEqual({ price: 'tea.unitPrice' });
    expect(see(data, { stock: '9' })?.fields).toEqual({ stock: 'tea.inStock' });
    const { tea: _, ...page } = data;
    expect(see(page, { stock: '9' })?.fields).toEqual({ stock: '(p.price)' });
  });

  it('makes a list of each kind when they are about two kinds of things', () => {
    const shops = ['Uji', 'Kaga'].map((town) => ({ town, open: true }));
    const data = { teas, shops, took: 9 };
    const shown = see(data, { name: 'Sencha', price: '9', town: 'Kaga' });
    expect(shown).toMatchObject({
      fields: {
        ...{ 'teas.name': 'teas[].names[].text', 'teas.price': 'teas[].price.amount' },
        'shops.town': 'shops[].town',
      },
      missing: [],
    });
    // Two teas are of one kind, and no row says both.
    expect(see(data, { one: 'Sencha', two: 'Hojicha' })?.missing).not.toEqual([]);
  });

  it('finds a value by its name before its place, and not by what only this one has', () => {
    const table = [
      { '(td:nth-child(1))': [{ '@text': 'Kind' }], '(td:nth-child(2))': [{ '@text': 'Green' }] },
      { '(td:nth-child(1))': [{ '@text': 'From' }], '(td:nth-child(2))': [{ '@text': 'Uji' }] },
    ];
    const told = {
      '(tr)': [{ '(td)': [{ '@text': 'Kind' }], '(td:nth-child(2))': [{ '@text': 'Green' }] }],
      '@ways': [{ '@way': '(tr)[(td)=Kind](td:nth-child(2))', '@called': 'Kind' }],
    };
    const data = { '(table:nth-child(3) > tr)': table, '@told': [told] };
    const more = { isOne: true, other: {}, isLike: true };
    expect(see(data, { kind: 'Green' }, more)?.fields).toEqual({
      kind: '(tr)[(td)=Kind](td:nth-child(2))',
    });
    // On the next page the same place says something else.
    const spots = {
      '(p.a)': [{ '@text': 'Green' }],
      '(p.long.name-of-it)': [{ '@text': 'Green' }],
    };
    const other = { '(p.long.name-of-it)': [{ '@text': 'Black' }] };
    expect(see(spots, { kind: 'Green' }, { ...more, other })?.fields).toEqual({
      kind: '(p.long.name-of-it)',
    });
  });

  it('takes the number that its name is beside, and no other one that is the same', () => {
    const issue = (...numbers: string[]) => ({
      '(a.index)': numbers.map((number) => ({ '@text': number })),
    });
    const tabs = ['4 Open', '2 Closed'].map((text) => {
      const [number = '', words = ''] = text.split(' ');
      return { '@text': text, '@number': number, '@words': words };
    });
    const way = (words: string) => ({ '@way': `(a)[@words=${words}]@number`, '@called': words });
    const data = {
      '(div.issue)': [issue('#4', '#2'), issue('#7'), issue('#1', '4', '2')],
      '(p.page)': [{ '@text': '2' }],
      '@told': [{ '(a)': tabs, '@ways': [], '@counted': [way('Open'), way('Closed')] }],
    };
    for (const isOne of [true, false]) {
      expect(see(data, { open: '4', closed_issues: '2' }, { isOne })).toMatchObject({
        fields: { open: '(a)[@words=Open]@number', closed_issues: '(a)[@words=Closed]@number' },
        values: { open: '4', closed_issues: '2' },
      });
    }
    // A row can have three of those, or one. And "#2" is the name of something.
    const { '@told': _, '(p.page)': __, ...rest } = data;
    expect(see(rest, { open: '4', closed: '2' })?.fields ?? {}).toEqual({});
    expect(see(rest, { number: '#7' }, { isSearch: true })?.fields).toEqual({
      number: '(div.issue)[](a.index)',
    });
  });

  it('takes a list of words for a list, also when there is one in it now', () => {
    const data = { tea: { name: 'Sencha', needs: ['Hot water'] } };
    const shown = see(data, { needs: 'Hot water' }, { isOne: true });
    expect(shown?.fields).toEqual({ needs: 'tea.needs[]' });
  });

  it('does not take one link of many for a list of what it says', () => {
    const link = (text: string, sold?: string) => ({
      '(> a)': [{ '@text': text }],
      ...(sold && { '(b)': [{ '@text': sold }] }),
    });
    const links = ['Our website', 'Fair Trade', 'Ask us', 'Ask us'].map((text) => link(text));
    const data = { '(ul.links > li)': [...links, {}] };
    const seen = { label: 'Fair Trade' };
    for (const isOne of [true, false]) {
      expect(see(data, seen, { isOne })).toMatchObject({
        ...{ fields: {}, missing: ['label'] },
        doubts: [
          {
            ...{ name: 'label', count: 4, others: ['Our website', 'Ask us'] },
            path: ['(ul.links > li)', true, '(> a)', 0, '@text'],
          },
        ],
      });
    }
    // What is sure is still there.
    const more = see({ ...data, tea: 'Sencha' }, { ...seen, tea: 'Sencha' }, { isOne: true });
    expect(more).toMatchObject({ fields: { tea: 'tea' }, missing: ['label'] });
    expect(more?.doubts).toHaveLength(1);

    const all = { label: '(ul.links > li)[](> a)' };
    // It is the answer to a search, or the list is called that, or no other one says anything.
    expect(see(data, seen, { isSearch: true })?.fields).toEqual(all);
    expect(see({ '(ul.labels > li)': links }, seen, { isOne: true })?.fields).toEqual({
      label: '(ul.labels > li)[](> a)',
    });
    expect(see({ '(ul.links > li)': [{}, links[1]] }, seen, { isOne: true })?.fields).toEqual(all);
    // Or two things that someone saw are in the same row.
    const sold = [link('Our website', '3'), link('Fair Trade', '1204')];
    const both = see({ '(ul.links > li)': sold }, { ...seen, sold: '1204' }, { isOne: true });
    expect(both?.fields).toEqual({ ...all, sold: '(ul.links > li)[](b)' });
  });

  it('does not take the third one of some links, because that is another one next time', () => {
    const texts = (all: string[]) => all.map((text) => ({ '@text': text }));
    const parts = [{ '(h2)': texts(['About']) }, { '(li > a)': texts(['Us', 'You', 'Fair']) }];
    const shown = see({ '(div.part)': parts }, { label: 'Fair' }, { isOne: true });
    expect(shown).toMatchObject({ fields: {}, missing: ['label'] });
    // After a search, a place by its number is one of what it found.
    const found = ['Gyokuro', 'Sencha', 'Hojicha'].map((name) => ({ '(h2)': texts([name]) }));
    const data = { '(a:nth-child(2) > h2)': texts(['Sencha']), '(main > a)': found };
    expect(see(data, { tea: 'Sencha' }, { isSearch: true })?.fields).toEqual({
      tea: '(main > a)[](h2)',
    });
  });

  it('does not take a place that only this one has, or that says the same for another one', () => {
    const text = (it: string) => [{ '@text': it }];
    const now = {
      '(#sencha)': text('Sencha ='),
      '(nav > a)': text('Sencha'),
      '(h1)': text('Sencha'),
    };
    const other = { '(nav > a)': text('Sencha'), '(h1)': text('Gyokuro') };
    const beside = { asked: ['sencha'], isOne: true, isLike: true, other, instead: ['gyokuro'] };
    const priced = (data: object, price: string) => ({ ...data, '(p.price)': text(price) });
    const shown = see(
      priced(now, '9'),
      { name: 'Sencha', price: '9' },
      {
        ...{ ...beside, other: priced(other, '24') },
      },
    );
    expect(shown?.fields).toEqual({ name: '(h1)', price: '(p.price)' });
    const { '(h1)': _, ...rest } = now;
    expect(see(rest, { name: 'Sencha' }, beside)).toBeUndefined();
  });

  it('finds "yes or no" only by its name, because no page says it like that', () => {
    const task = { title: 'Plan the boxes', done: false, is_favorite: false, repeats: true };
    const seen = { title: 'Plan the boxes', done: 'false', favorite: 'false' };
    expect(see({ task }, seen, { isOne: true })).toMatchObject({
      fields: { title: 'task.title', done: 'task.done', favorite: 'task.is_favorite' },
      values: { done: 'false', favorite: 'false' },
      missing: [],
    });
    const other = see({ task }, { title: 'Plan the boxes', done: 'true' }, { isOne: true });
    expect(other?.missing).toEqual(['done']);
  });

  it('says what is not there', () => {
    expect(see({ teas }, { name: 'Sencha', cup: 'A small one' })?.missing).toEqual(['cup']);
    expect(see({ teas }, { cup: 'A small one' })).toBeUndefined();
    // A word in a long text is not what the text says.
    const text = 'We have Sencha, and a lot of other teas that you may like as well as that one';
    expect(see({ text }, { name: 'Sencha' })).toBeUndefined();
    expect(see({ text: 'Sencha tea' }, { name: 'Sencha' })?.fields).toEqual({ name: 'text' });
  });

  it('is not what is there for every question', () => {
    const menu = { open: 'From nine to five', teas };
    const seen = { hours: 'From nine to five' };
    expect(see(menu, seen, { other: menu })).toBeUndefined();
    expect(see({ teas }, { name: 'Sencha', price: '9' }, { other: { teas } })).toBeUndefined();
  });
});
