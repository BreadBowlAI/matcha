import { describe, expect, it, vi } from 'vitest';
import { textOf } from '../src/fields.ts';
import { type Once, waysFrom } from '../src/keeping.ts';
import type { Asking, Sending } from '../src/sending.ts';
import { PageWords } from '../src/words.ts';
import { writeAsking } from '../src/write.ts';

const get = (address: string, more: Partial<Asking> = {}): Asking => ({
  ...{ do: 'get', address, headers: {}, fields: {}, ...more },
});
const send = (address: string, more: Partial<Sending> = {}): Sending => ({
  ...{ do: 'send', method: 'POST', address, headers: {}, fields: {}, ...more },
});
const teas = [
  { title: 'Gyokuro of spring', sold: 18843 },
  { title: 'Sencha of summer', sold: 1204 },
];
const lines = teas.flatMap(({ title, sold }) => [title, `${sold.toLocaleString('en')} sold`]);

interface Given {
  url?: string;
  lines?: string[];
  /** What comes back for something else, by address. Without it the site has nothing for that. */
  others?: Record<string, unknown>;
}
async function work(all: Once[], values: Record<string, string>, given: Given = {}) {
  const page = new PageWords(given.lines ?? lines, {
    url: given.url ?? 'https://shop.example/find',
  });
  const ask = vi.fn(async ({ address }: Asking) => given.others?.[address]);
  const { ways, ...rest } = await waysFrom(all, page, values, ask);
  const steps = ways.map((one) =>
    one.steps.map((step) =>
      step.do === 'get' ? writeAsking(step) : `${step.method} ${step.address}`,
    ),
  );
  return { ...rest, ways, steps, asked: ask.mock.calls.map(([{ address }]) => address) };
}

describe('working out a shortcut', () => {
  const found: Once = { request: 'r2', step: get('/api/teas?q=green+tea&n=20'), data: { teas } };
  const nothing = { '/api/teas?q=zqxvkj&n=20': { teas: [] } };

  it('finds the question behind a page, and puts the blank where the words were', async () => {
    const menu: Once = { request: 'r1', step: get('/api/menu'), data: { all: ['Home', 'Cart'] } };
    const { ways, steps, asked } = await work(
      [menu, found],
      { words: 'Green tea' },
      { others: nothing },
    );
    expect(steps).toEqual([
      ["get('/api/teas?q={words}&n=20', { title: 'teas[].title', sold: 'teas[].sold' })"],
    ]);
    expect(ways[0]?.sample.rows).toEqual([
      { title: 'Gyokuro of spring', sold: '18843' },
      { title: 'Sencha of summer', sold: '1204' },
    ]);
    // Only the one that could be it is asked again, and about nonsense.
    expect(asked).toEqual(['/api/teas?q=zqxvkj&n=20']);
  });

  it('finds the words in the path, and deep in what was sent', async () => {
    const body = { all: { filters: [{ all: { q: 'green tea', page: 1 } }], user: 'green teapot' } };
    const steps: Asking[] = [
      get('/teas/green%20tea/all'),
      get('/api/find', { method: 'POST', body }),
    ];
    for (const [step, expected] of [
      [steps[0], "get('/teas/{words}/all', "],
      [steps[1], "body: { filters: [{ q: '{words}', page: 1 }], user: 'green teapot' }"],
    ] as const) {
      const all = [{ ...found, step: step as Asking }];
      const others = { '/teas/zqxvkj/all': {}, '/api/find': {} };
      expect((await work(all, { words: 'green tea' }, { others })).steps[0]?.[0]).toContain(
        expected,
      );
    }
  });

  it('keeps nothing when the site says the same for nonsense', async () => {
    const same = { '/api/teas?q=zqxvkj&n=20': { teas } };
    const { ways, silent } = await work([found], { words: 'green tea' }, { others: same });
    expect(ways).toEqual([]);
    expect(silent).toEqual(['r2']);
  });

  it('compares with another one that the page leads to, when there is nothing for nonsense', async () => {
    const tea = (title: string) => ({ menu: 'All our teas', tea: { title } });
    const one: Once = {
      request: 'r1',
      step: get('/api/teas/sencha'),
      data: tea('Sencha of summer'),
    };
    const page = {
      url: 'https://shop.example/teas/sencha',
      lines: ['All our teas', 'Sencha of summer', 'link "Hojicha" -> /teas/hojicha'],
    };
    const others = { '/api/teas/hojicha': tea('Hojicha of autumn') };
    const { steps, asked } = await work([one], { tea: 'sencha' }, { ...page, others });
    expect(steps).toEqual([["get('/api/teas/{tea}', { title: 'tea.title' })"]]);
    expect(asked).toEqual(['/api/teas/zqxvkj', '/api/teas/hojicha']);
  });

  it('links two questions when the second needs something from the first', async () => {
    const first: Once = {
      request: 'r1',
      step: get('/api/who?name=ada'),
      data: { people: [{ id: 'u-7781', name: 'Ada' }] },
    };
    const second: Once = { request: 'r2', step: get('/api/of/u-7781'), data: { teas } };
    const others = { '/api/who?name=zqxvkj': { people: [] } };
    const { ways, steps } = await work([first, second], { name: 'ada' }, { others });
    expect(ways[0]?.requests).toEqual(['r1', 'r2']);
    expect(steps[0]).toEqual([
      "get('/api/who?name={name}', { id: 'people[name={name}].id' })",
      "get('/api/of/{id}', { title: 'teas[].title', sold: 'teas[].sold' })",
    ]);
    // An id that is there for anyone says nothing about who was meant.
    const anyone = { '/api/who?name=zqxvkj': { people: [{ id: 'u-7781', name: 'zqxvkj' }] } };
    expect((await work([first, second], { name: 'ada' }, { others: anyone })).ways).toEqual([]);
  });

  it('never asks what was sent again', async () => {
    const all: Once[] = [
      { request: 'r3', step: send('/api/say', { body: { all: { text: 'Hi Ada' } } }) },
    ];
    const { ways, asked } = await work(all, { text: 'Hi Ada' });
    expect(ways[0]?.steps[0]).toMatchObject({ do: 'send', body: { all: { text: '{text}' } } });
    expect(asked).toEqual([]);
  });

  it('says what it is not sure about', async () => {
    const twice = { ...found, step: get('/api/teas?n=2&page=2') };
    expect((await work([twice], { count: '2' })).unclear).toEqual([
      '"2" is there 2 times: n, page. Call the blank the same as the right one.',
    ]);
    const named = await work([twice], { page: '2' }, { others: { '/api/teas?n=2&page=3': {} } });
    expect(named.steps[0]?.[0]).toContain("get('/api/teas?n=2&page={page}'");
    const parts = { ...found, step: get('/api/ada/engine') };
    expect((await work([parts], { repo: 'ada/engine' })).unclear).toEqual([
      '"ada/engine" is more than one part of the address. Give each a blank of its own, like repo1=ada repo2=engine.',
    ]);
  });

  it('leaves what a page lends as it is, and looks there without the search', async () => {
    const step = get('/api/teas?q=tea', {
      headers: { 'x-key': { page: 'https://shop.example/find?q=tea' } },
    });
    const others = { '/api/teas?q=zqxvkj': { teas: [] } };
    const { steps } = await work([{ ...found, step }], { words: 'tea' }, { others });
    expect(steps[0]?.[0]).toContain("'x-key': page('https://shop.example/find')");
  });

  it('works without any blanks, for a page that is the same for everyone', async () => {
    const { ways, asked } = await work([{ ...found, step: get('/api/top') }], {});
    expect(Object.values(ways[0]?.steps[0]?.fields ?? {}).map(textOf)).toEqual([
      ...['teas[].title', 'teas[].sold'],
    ]);
    expect(asked).toEqual([]);
  });
});
