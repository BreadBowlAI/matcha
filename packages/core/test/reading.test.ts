import type { Asking } from '@matcha/manifest';
import { describe, expect, it } from 'vitest';
import type { Look } from '../src/ports.ts';
import { agent, setup } from './setup.ts';

type Row = Record<string, string>;

const teas: Record<string, Row> = {
  1: { name: 'Gyokuro', sold: '12' },
  2: { name: 'Sencha', sold: '7' },
  3: { name: 'Hojicha', sold: '31' },
  40: { name: 'Kukicha', sold: '5' },
};

/**
 * A site with a page for each tea. `answers` is what it says when it is asked for the data of one, and `addressOf`
 * where the page of one asks for it.
 */
async function start(answers = teas, addressOf = (_id: string) => '/api/teas/{id}') {
  const made = setup();
  await made.matcha.call(agent, 'open', { url: 'https://shop.example.com' });
  const [browser] = made.browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  let last = 1;
  const pages = new Map<string, string>();
  const look = (tab: string): Look => ({
    ...{ tab, url: pages.get(tab) ?? 'https://shop.example.com/', title: 'Tea' },
    ...{ lines: ['paragraph "Tea"'], hidden: [], notices: [] },
  });
  browser.tabs.mockImplementation(async () => ['t1', ...pages.keys()].map(look));
  browser.open.mockImplementation((async (url: string) => {
    const tab = `t${++last}`;
    pages.set(tab, `https://${url}`);
    return look(tab);
  }) as typeof browser.open);
  browser.look.mockImplementation((async (tab: string) => look(tab)) as typeof browser.look);
  browser.workOut.mockImplementation(async (tab, values, seen) => {
    const step: Asking = {
      ...{ do: 'get', address: addressOf(values.id ?? ''), headers: {} },
      fields: Object.fromEntries(Object.keys(seen).map((name) => [name, [name]])),
    };
    const its = teas[values.id ?? ''] ?? {};
    const isThere = Object.entries(seen).every(([name, value]) => its[name] === value);
    return {
      ...{ url: look(tab).url, notices: [], refused: [], sent: [], silent: [], copied: [] },
      unclear: isThere ? [] : ['Nothing that came back says that.'],
      ways: isThere
        ? [
            {
              requests: ['r1'],
              steps: [step],
              score: 1,
              others: [],
              sample: { values: seen, rows: [] },
            },
          ]
        : [],
    };
  });
  browser.get.mockImplementation(async ({ address, fields }) => {
    const its = answers[address.split('/').at(-1) ?? ''] ?? {};
    const values = Object.fromEntries(Object.keys(fields).map((name) => [name, its[name] ?? null]));
    return { url: address, status: 200, values, rows: [], missing: {} };
  });
  const read = (want: string[], more: object = {}) =>
    made.matcha.call(agent, 'do', {
      ...{ tab: 'shop.example.com/teas/{id}', each: 'id\n1\n2\n3\n40', want, ...more },
    });
  const opened = () =>
    browser.open.mock.calls.map(([url]: unknown[]) => String(url).split('/').at(-1));
  return { ...made, browser, read, opened };
}

describe('reading the same for a table', () => {
  it('looks at two pages, and asks for the others without one', async () => {
    const { read, opened, browser } = await start();
    const done = await read(['name=Gyokuro', 'sold=12']);
    expect(done).toMatchObject({ tab: '', problems: [], not_done: [], each: { of: 4, done: 4 } });
    expect(done.each?.rows).toEqual(['1', '2', '3', '40'].map((id) => ({ id, ...teas[id] })));
    // The second one is the one that is least like the first.
    expect(opened()).toEqual(['1', '40']);
    expect(browser.close.mock.calls.map(([tab]: unknown[]) => tab).toSorted()).toEqual([
      't2',
      't3',
    ]);
    expect(done.notices).toEqual([
      'It looked at the page of rows 1,4, and asked the site for the others in the same way, without a page.',
    ]);
  });

  it('does not believe an answer that the page of another one does not have', async () => {
    // Inside of the site, number 40 is another tea.
    const { read, browser } = await start({ ...teas, 40: { name: 'Bancha', sold: '1' } });
    browser.teach.mockRejectedValue(new Error('Nobody should be here.'));
    const steps = ['go:/teas/{id}'];
    await expect(read(['name=Gyokuro'], { steps })).rejects.toThrow(
      'What comes back for another row is not what its page says. So nothing more was asked. This was the first of 4',
    );
  });

  it('wants the page of another one to ask in the same way', async () => {
    // Number 1 has the same number inside of the site, and number 40 has another one there.
    const { read } = await start(teas, (id) => (id === '1' ? '/api/teas/{id}' : '/api/teas/312'));
    const steps = ['go:/teas/{id}'];
    await expect(read(['name=Gyokuro'], { steps })).rejects.toThrow('So nothing more was asked.');
  });

  it('does not believe what the page of another one does not say', async () => {
    const { read, browser } = await start();
    const workOut = browser.workOut.getMockImplementation();
    // Beside the name of each tea is the one of the week, and on the first page both are the same.
    browser.workOut.mockImplementation(async (tab, values, seen) => ({
      ...(await workOut?.(tab, values, seen)),
      ...({ unsaid: values.id === '1' ? [] : ['name'] } as Awaited<
        ReturnType<typeof browser.workOut>
      >),
    }));
    const steps = ['go:/teas/{id}'];
    await expect(read(['name=Gyokuro'], { steps })).rejects.toThrow('So nothing more was asked.');
  });

  it('looks at the next one when one has nothing', async () => {
    const { read, opened } = await start({ ...teas, 40: {} });
    const done = await read(['name=Gyokuro']);
    expect(opened()).toEqual(['1', '2']);
    expect(done.each).toMatchObject({ of: 4, done: 4 });
    expect(done.notices.join(' ')).toContain('It looked at the page of rows 1-2, and asked');
  });

  it('leaves the page open when it does not say that', async () => {
    const { read, browser } = await start();
    browser.teach.mockImplementation((async (_: string, _map: object, told: object) => ({
      ...{ kind: { address: '/teas/{id}', blanks: {} }, learned: [], lessons: {}, moves: [] },
      ...{ values: {}, absent: Object.keys(told), vague: [], few: [], unpicked: [] },
    })) as never);
    await expect(read(['name=Bancha'])).rejects.toThrow('Nothing that came back says that.');
    expect(browser.close).not.toHaveBeenCalled();
  });

  it.each<[string, string[], object]>([
    [
      'Row 2 has nothing for words. Nothing was asked.',
      ['name=Gyokuro'],
      { each: 'words\n"tea"\n" "', tab: 'shop.example.com', steps: ['Words={words}'] },
    ],
    ['id is what you typed.', ['id=1'], {}],
    ['--want is for a table', ['name=Gyokuro'], { each: undefined, tab: 't1' }],
    ['Say what to do for each row', [], {}],
  ])('says what is wrong before anything is asked: %s', async (problem, want, more) => {
    const { read, browser } = await start();
    await expect(read(want, more)).rejects.toThrow(problem);
    expect(browser.open).not.toHaveBeenCalled();
  });
});
