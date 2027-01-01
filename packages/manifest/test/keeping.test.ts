import { describe, expect, it, vi } from 'vitest';
import { textOf } from '../src/fields.ts';
import { type Once, waysFrom } from '../src/keeping.ts';
import { type Asking, type Sending, type Sent, sentFrom } from '../src/sending.ts';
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
  /** What someone saw on the page, and wants to know. */
  seen?: Record<string, string>;
}
async function work(
  all: Once[],
  values: Record<string, string>,
  { help, ...given }: Given & { help?: Parameters<typeof waysFrom>[5] } = {},
) {
  const page = new PageWords(given.lines ?? lines, {
    url: given.url ?? 'https://shop.example/find',
  });
  const ask = vi.fn(async ({ address }: Asking) => given.others?.[address]);
  const { ways, ...rest } = await waysFrom(all, page, values, ask, given.seen, help);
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

  it('gives another one to try, and writes a blank where some data is called what was asked for', async () => {
    const sold = (name: string, count: number) => ({ sold: { month: { [name]: count } } });
    const one: Once = {
      ...{ request: 'r1', step: get('/api/teas/sencha.json'), data: sold('sencha', 1204) },
    };
    const page = {
      url: 'https://shop.example/teas/sencha',
      lines: [
        ...['link "All" -> /teas/all.json', 'link "New" -> /teas/sencha-2.1'],
        ...['link "Talk" -> /teas/Talk:sencha', '# Sencha', '1,204 sold'],
        'link "Hojicha" -> /teas/hojicha',
      ],
    };
    const others = { '/api/teas/hojicha.json': sold('hojicha', 77) };
    const { steps, another } = await work([one], { tea: 'sencha' }, { ...page, others });
    expect(steps).toEqual([["get('/api/teas/{tea}.json', { month: 'sold.month.{tea}' })"]]);
    expect(another).toEqual({ tea: 'hojicha' });
  });

  it('compares a search with a word that the page says a lot, when there is nothing for nonsense', async () => {
    const written = (names: string[]) => ({
      '(li.menu)': ['Our shops', 'Our prices'].map((text) => ({ '@text': text })),
      '(li.tea)': names.map((name) => ({ '(h3)': [{ '@text': name }] })),
    });
    const names = ['Sencha tea of Shizuoka', 'Tea powder', 'Hojicha tea of Shizuoka'];
    const one: Once = { request: 'r1', step: get('/teas?q=tea'), data: written(names) };
    const lines = ['Our shops', 'Our prices', '# Results', ...names];
    const others = { '/teas?q=shizuoka': written(['Oolong of Shizuoka']) };
    const { steps, asked } = await work([one], { words: 'tea' }, { lines, others });
    expect(asked).toEqual(['/teas?q=zqxvkj', '/teas?q=shizuoka']);
    expect(steps).toEqual([["get('/teas?q={words}', { title: '(li.tea)[](h3)' })"]]);
    // More than one blank could be a pair that the site does not have.
    const two = await work([one], { words: 'tea', page: '2' }, { lines, others });
    expect(two.asked).not.toContain('/teas?q=shizuoka');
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

  it('does not take a list that the page made for what someone typed', async () => {
    const step = get('/api/prices?ids=sencha,hojicha,gyokuro.jp,green.tea,bancha');
    const others = { '/api/prices?ids=sencha,hojicha,gyokuro.jp,zqxvkj,bancha': {} };
    const made = { ...found, step };
    expect((await work([made], { words: 'gyokuro' }, { others })).ways).toEqual([]);
    const typed = { ...found, step: get('/api/teas?q=green, black, and white tea') };
    const { steps } = await work(
      [typed],
      { words: 'white tea' },
      { others: {}, seen: { a: '1204' } },
    );
    expect(steps[0]?.[0]).toContain('and%20{words}');
  });

  it('looks for what someone saw, and nothing else', async () => {
    const { steps, ways } = await work(
      [found],
      { words: 'green tea' },
      { others: nothing, seen: { count: '1,204' } },
    );
    expect(steps).toEqual([["get('/api/teas?q={words}&n=20', { count: 'teas[].sold' })"]]);
    expect(ways[0]?.sample.rows).toEqual([{ count: '18843' }, { count: '1204' }]);
  });

  it('puts two answers together when each says a part of it', async () => {
    const tea: Once = {
      ...{ request: 'r3', step: get('/api/teas/sencha') },
      data: { tea: { title: 'Sencha' } },
    };
    const price: Once = {
      ...{ request: 'r4', step: get('/api/prices?tea=sencha') },
      data: { price: 9.5, rate: 1.1 },
    };
    const url = 'https://shop.example/teas/sencha';
    const seen = { name: 'Sencha', price: '9.5' };
    const { steps, ways } = await work([tea, price], { tea: 'sencha' }, { url, seen });
    expect(steps).toEqual([
      [
        "get('/api/prices?tea={tea}', { price: 'price' })",
        "get('/api/teas/{tea}', { name: 'tea.title' })",
      ],
    ]);
    expect(ways[0]).toMatchObject({
      ...{ requests: ['r4', 'r3'], sample: { values: { price: '9.5', name: 'Sencha' } } },
    });
    const more = { url, seen: { ...seen, cup: 'A small one' } };
    const { unclear } = await work([tea, price], { tea: 'sencha' }, more);
    expect(unclear).toEqual([
      'Nothing that came back says cup="A small one". r4 says price. r3 says name. Say it the way the page has it, or leave it out.',
    ]);
  });

  it('knows a page about one thing by an id in its address', async () => {
    const data = { info: { title: 'Sencha in ten minutes', views: 1204 }, teas };
    const one: Once = { request: 'r1', step: get('/watch?v=x9Zk1'), data };
    const others = { '/watch?v=zqxvkj': { teas } };
    const watch = { lines: ['# Sencha in ten minutes', '1,204 views', ...lines], others };
    const url = 'https://shop.example/watch?v=x9Zk1';
    const { steps } = await work([one], { id: 'x9Zk1' }, { ...watch, url });
    expect(steps[0]?.[0]).toMatch(/title: 'info\.title', views: 'info\.views'/);
  });

  it('never asks what was sent again', async () => {
    const all: Once[] = [
      { request: 'r3', step: send('/api/say', { body: { all: { text: 'Hi Ada' } } }) },
    ];
    const { ways, asked } = await work(all, { text: 'Hi Ada' });
    expect(ways[0]?.steps[0]).toMatchObject({ do: 'send', body: { all: { text: '{text}' } } });
    expect(asked).toEqual([]);
  });

  it('gives a way with all of it too, for something new that someone made', async () => {
    const label = { id: 7, name: 'Loud', color: 'red' };
    const page: Once = { request: 'r1', step: get('/api/labels/7'), data: label, turn: 0 };
    const body = { all: { id: 7, name: 'Quiet', color: 'red' } };
    const saved: Once = { request: 'r2', step: send('/api/labels/7', { body }), turn: 1 };
    const { ways, copied } = await work([page, saved], { id: '7', name: 'Quiet' });
    expect(ways).toEqual([]);
    expect(copied).toMatchObject([
      {
        ...{ request: 'r2', names: ['color'], isLeftOut: false },
        way: { requests: ['r2'], steps: [{ do: 'send', address: '/api/labels/{id}' }] },
      },
    ]);
    expect(copied[0]?.way?.steps[0]).toMatchObject({ body: { all: { color: 'red' } } });
  });

  it('puts a short id in all places that are about the same thing', async () => {
    const sent = (address: string, all: Record<string, unknown>): Once => ({
      ...{ request: 'r2', step: send(address, { body: { all } as Sent }), turn: 1 },
    });
    // With the 7 left in the address, all others would be written over this one.
    for (const name of ['id', 'task']) {
      const both = await work([sent('/api/tasks/7', { id: 7, done: true })], { [name]: '7' });
      expect(both.steps).toEqual([[`POST /api/tasks/{${name}}`]]);
      expect(both.ways[0]?.steps[0]).toMatchObject({
        body: { all: { id: { number: `{${name}}` } } },
      });
    }
    const other = await work([sent('/api/tasks/7', { stars: 7 })], { stars: '7' });
    expect(other.ways).toEqual([]);
    expect(other.unclear.join()).toContain('Then give it a blank of its own, like its_id=7.');
    const apart = await work([sent('/api/tasks/7', { stars: 7 })], { stars: '7', its_id: '7' });
    expect(apart.ways[0]?.steps[0]).toMatchObject({
      ...{ address: '/api/tasks/{its_id}', body: { all: { stars: { number: '{stars}' } } } },
    });
    // It is in project 7 too, and that is no other one for the next task.
    const project = sent('/api/tasks/7', { id: 7, project_id: 7, done: true });
    expect((await work([project], { id: '7' })).ways[0]?.steps[0]).toMatchObject({
      ...{ address: '/api/tasks/{id}', body: { all: { project_id: 7 } } },
    });
  });

  it('says what else was sent when only some of the values are in it', async () => {
    const task = { id: 40, title: 'Repair the alarm', done: false, priority: 0 };
    const page: Once = { request: 'r1', step: get('/api/tasks/40'), data: task, turn: 0 };
    const body = { all: { ...task, priority: 4 } };
    const saved: Once = { request: 'r2', step: send('/api/tasks/40', { body }), turn: 1 };
    const { ways, near } = await work([page, saved], { id: '40', level: 'Urgent' });
    expect(ways).toEqual([]);
    expect(near).toEqual({ request: 'r2', has: ['id'], lacks: ['level'], sent: ['priority=4'] });
    expect((await work([page, saved], { id: '40', level: '4' })).near).toBeUndefined();
  });

  it('takes what someone sent, and not what the page of it had asked before', async () => {
    const url = 'https://shop.example/teas/75';
    const step = get('/api/teas/75');
    const data = { title: 'Sencha', sold: 1204 };
    const save = { request: 'r5', step: send('/api/teas/75', { method: 'PATCH', body: true }) };
    const others = { '/api/teas/zqxvkj': undefined };
    const how = { lines: ['# Sencha', '1,204 sold'], url, others };
    const first = async (all: Once[]) => {
      const { ways, silent } = await work(all, { id: '75' }, how);
      expect(silent).toEqual([]);
      return ways[0]?.requests;
    };
    const page = { request: 'r3', step, data, turn: 1 };
    const none = { request: 'r4', step: get('/api/teas/75/notes'), data: [], turn: 1 };
    expect(await first([page, none, { ...save, turn: 2 }])).toEqual(['r5']);
    // Many ask for all of it again after that.
    const again = { ...page, request: 'r6', turn: 2 };
    expect(await first([page, none, { ...save, turn: 2 }, again])).toEqual(['r5']);
    // But one that is new came of the same thing that was done, and the page shows what it says.
    expect(await first([{ ...save, turn: 2 }, again])).toEqual(['r6']);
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

  it('knows what each change is called in a list of changes', async () => {
    const op = (path: string, value: unknown) => ({ op: 'replace', path, value });
    const patch = (...all: unknown[]) => {
      const body = sentFrom(JSON.stringify(all), 'application/json-patch+json') ?? null;
      return { ...found, step: send('/api/teas/75', { method: 'PATCH', body }), data: undefined };
    };
    const both = patch(op('/rank', 2), op('/shelf/size', 2), op('/title', 'Tea'));
    const { ways } = await work([both], { id: '75', rank: '2' });
    expect(ways[0]?.steps[0]).toMatchObject({
      address: '/api/teas/{id}',
      body: [
        { all: { op: 'replace', path: '/rank', value: { number: '{rank}' } } },
        { all: { path: '/shelf/size', value: 2 } },
        { all: { path: '/title' } },
      ],
    });
    expect((await work([both], { id: '75', count: '2' })).unclear).toEqual([
      '"2" is there 2 times: rank, size. Call the blank the same as the right one.',
    ]);
    // What it does with it, and where, are no values that someone gave.
    const { near } = await work([both], { id: '75', rank: 'High', how: 'replace' });
    expect(near).toMatchObject({
      ...{ has: ['id'], lacks: ['rank', 'how'] },
      sent: ['rank=2', 'size=2', 'title=Tea'],
    });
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

  const form = (all: Record<string, string>, rest?: { page: string }): Sent => ({
    ...{ written: 'form', of: { all } },
    ...(rest && { rest }),
  });

  it('takes the page of a form along when that has another number in it each time', async () => {
    const from = 'https://shop.example/teas/new';
    const body = form({ number: '812', kind: 'green', name: 'Sencha' });
    const one: Once = { request: 'r1', step: send('/teas', { body }), from };
    const asForm = async () =>
      send('/teas', { body: form({ kind: 'green', name: 'Sencha' }, { page: '/teas/new' }) });
    const now = (number: string) => async () => [
      { name: 'number', value: number, isHidden: true },
      { name: 'kind', value: 'black', isHidden: false },
      { name: 'name', value: '', isHidden: false },
    ];
    const written = async (formOf: ReturnType<typeof now>) => {
      const { ways } = await work([one], { name: 'Sencha' }, { help: { formOf, asForm } });
      return ways.flatMap(({ steps }) => steps.map((step) => writeAsking(step)));
    };
    expect(await written(now('813'))).toEqual([
      "send('POST /teas', form({ kind: 'green', name: '{name}' }, page('/teas/new')))",
    ]);
    // Nothing of it is made for this one only, so nobody has to open that page again.
    expect(await written(now('812'))).toEqual([
      "send('POST /teas', form({ number: '812', kind: 'green', name: '{name}' }))",
    ]);
  });

  it('takes all else from the page of each one, when a form has what belongs to one only', async () => {
    const body = form({ name: 'Sencha', price: '9' });
    const from = 'https://shop.example/teas/7/edit?tab=1';
    const one: Once = { request: 'r1', step: send('/teas/7', { body }), from };
    const filled = [
      { name: 'name', value: 'Sencha', isHidden: false },
      { name: 'price', value: '5', isHidden: false },
    ];
    const formOf = async () => filled;
    const values = { id: '7', price: '9' };
    const alone = await work([one], values, { help: { formOf } });
    expect(alone).toMatchObject({ ways: [], copied: [{ names: ['name'] }] });
    const asForm = async () => send('/teas/7', { body: form({ price: '9' }, { page: from }) });
    const { ways, copied } = await work([one], values, { help: { formOf, asForm } });
    expect(copied).toEqual([]);
    expect(ways.map(({ steps }) => steps.map((step) => writeAsking(step)))).toEqual([
      [
        "send('POST /teas/{id}', form({ price: '{price}' }, page('https://shop.example/teas/{id}/edit?tab=1')))",
      ],
    ]);
  });

  describe('what a thing belongs to', () => {
    const shelves = [
      { id: 1, title: 'Top' },
      { id: 2, title: 'Middle' },
      { id: 3, title: 'Cellar' },
    ];
    const menu: Once = { request: 'r1', step: get('/api/shelves?all=1'), data: shelves };
    const crate = { id: 101, label: 'Cups', shelf_id: 2, weight: 3 };
    const one: Once = { request: 'r2', step: get('/api/crates/101'), data: crate };
    const page = {
      url: 'https://shop.example/crate/101',
      lines: ['link "Top"', 'link "Middle"', 'link "Cellar"', '# Cups', 'paragraph "Middle"'],
    };
    const joined = [
      "get('/api/crates/{id}', { label: 'label', shelf_id: 'shelf_id' })",
      "get('/api/shelves?all=1', { shelf: '[id={shelf_id}].title' })",
    ];

    it('is looked up in the list that has its name', async () => {
      const seen = { label: 'Cups', shelf: 'Middle' };
      const { steps, ways } = await work([menu, one], { id: '101' }, { ...page, seen });
      expect(steps).toEqual([joined]);
      expect(ways[0]).toMatchObject({
        requests: ['r2', 'r1'],
        sample: { values: { label: 'Cups', shelf: 'Middle' } },
      });
      const alone = await work([menu, one], { id: '101' }, { ...page, seen: { shelf: 'Middle' } });
      expect(alone.steps).toEqual([[joined[0]?.replace("label: 'label', ", ''), joined[1]]]);
    });

    it('is not any list that has the same number', async () => {
      const seen = { label: 'Cups', shelf: 'Middle' };
      const other = async (crate: object, list: unknown = shelves, address = '/api/shelves') => {
        const all = [
          { ...menu, step: get(address), data: list },
          { ...one, data: crate },
        ];
        return (await work(all, { id: '101' }, { ...page, seen })).steps;
      };
      // Nothing says that its weight is the number of a shelf.
      expect(await other({ id: 101, label: 'Cups', weight: 2 })).toEqual([]);
      expect(await other({ ...crate, shelf_id: 3 })).toEqual([]);
      // With two of that number, nobody knows which one it is.
      expect(await other(crate, [...shelves, { id: 2, title: 'Attic' }])).toEqual([]);
      expect(
        await other({ id: 101, label: 'Cups', place: { id: 2 } }, { places: shelves }, '/api/all'),
      ).toEqual([
        [
          "get('/api/crates/{id}', { label: 'label', its_id: 'place.id' })",
          "get('/api/all', { shelf: 'places[id={its_id}].title' })",
        ],
      ]);
    });
  });
});
