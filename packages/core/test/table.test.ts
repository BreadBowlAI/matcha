import type { Sending, Sent, WayFound } from '@matcha/manifest';
import { describe, expect, it } from 'vitest';
import type { Judging, Look, SendAnswer, Target, WorkedOut } from '../src/ports.ts';
import { agent, setup } from './setup.ts';

type Row = Record<string, string>;
/** What a page sent for one row, in the words of a shortcut. */
type Told = Partial<WorkedOut> | ((values: Row) => Partial<WorkedOut>);

const close = (body: Sent = { all: { done: true } }): Sending => ({
  ...{ do: 'send', method: 'PATCH', address: '/api/tasks/{id}', headers: {}, fields: {}, body },
});
const way = (step: Sending, request = 'r9'): WayFound => ({
  ...{ requests: [request], steps: [step], score: 0, others: [] },
  sample: { values: {}, rows: [] },
});
const sent = (step = close()): Partial<WorkedOut> => ({ sent: ['r9'], ways: [way(step)] });

/** A site with a page for each task. `told` is what Matcha makes of what the page sent. */
async function start(
  told: Told = sent(),
  answer: (id: string) => Partial<SendAnswer> = () => ({}),
) {
  const made = setup();
  await made.matcha.call(agent, 'open', { url: 'https://todo.example.com' });
  const [browser] = made.browsers;
  if (!browser) throw new Error('There is no browser.');
  browser.open.mockClear();
  let last = 1;
  const pages = new Map<string, string>();
  const look = (tab: string): Look => ({
    ...{ tab, url: pages.get(tab) ?? 'https://todo.example.com/', title: 'Task' },
    ...{ lines: ['button "Done" [e1]', 'paragraph "Saved"'], hidden: [], notices: [] },
  });
  browser.tabs.mockImplementation(async () => [look('t1')]);
  browser.open.mockImplementation((async (url: string) => {
    const tab = `t${++last}`;
    pages.set(tab, url.includes('://') ? url : `https://${url}`);
    return look(tab);
  }) as typeof browser.open);
  browser.look.mockImplementation((async (tab: string) => look(tab)) as typeof browser.look);
  browser.act.mockImplementation((async (tab: string) => {
    const { lines: _, ...page } = look(tab);
    return { ...page, added: [], gone: [], now: [], what: 'button "Done"' };
  }) as unknown as typeof browser.act);
  browser.find.mockImplementation((async (_tab: string, name: string): Promise<Target> => {
    return name === 'Words' || name === 'Priority'
      ? { ref: 'e2', is: 'field' }
      : { ref: 'e1', is: 'button' };
  }) as typeof browser.find);
  browser.workOut.mockImplementation(async (tab, values) => ({
    ...{ url: look(tab).url, notices: [], refused: [], sent: [], unclear: [], silent: [] },
    ...{ ways: [], copied: [], ...(typeof told === 'function' ? told(values) : told) },
  }));
  browser.requestOf.mockImplementation((async (tab: string, request: string) => {
    const id = Number(/\d+$/.exec(look(tab).url)?.[0]);
    return {
      request,
      method: 'PATCH',
      url: '',
      type: 'fetch',
      status: 200,
      body: JSON.stringify({ id, done: true }),
    };
  }) as typeof browser.requestOf);
  browser.send.mockImplementation(async ({ address }) => {
    // A site takes a moment.
    await new Promise((done) => setTimeout(done, 2));
    const id = /\d+$/.exec(address)?.[0] ?? '';
    const made = { answer: `id ${id}`, done: 'true' };
    return { url: address, status: 200, values: {}, rows: [], missing: {}, made, ...answer(id) };
  });
  const table = (each: string, more: object = {}) =>
    made.matcha.call(agent, 'do', {
      ...{ tab: 'todo.example.com/tasks/{id}', steps: ['Done'], each, seconds: 0, ...more },
    });
  const opened = () =>
    browser.open.mock.calls.map(([url]: unknown[]) => String(url).split('/').at(-1));
  const told_ = () => browser.send.mock.calls.map(([{ address }]) => address.split('/').at(-1));
  return { ...made, browser, table, opened, sent: told_, pages };
}

const ids = (...all: (number | string)[]) => ['id', ...all].join('\n');

describe('doing the same for a table', () => {
  it('does two on the page, and the others the way that those were sent', async () => {
    const { table, opened, sent, browser } = await start();
    const done = await table(ids(7, 8, 9, 10, 11));
    // The second one is the one that is least like the first.
    expect(opened()).toEqual(['7', '11']);
    expect(sent()).toEqual(['8', '9', '10']);
    expect(done).toMatchObject({ tab: '', problems: [], not_done: [], each: { of: 5, done: 5 } });
    expect(done.each?.rows).toEqual(
      ['7', '8', '9', '10', '11'].map((id) => ({ id, answer: `id ${id}`, done: 'true' })),
    );
    expect(done.notices).toEqual([
      'It did rows 1,5 on the page, and the others the way that the page sent those, without a page.',
    ]);
    // Nobody is left with tabs that nobody asked for.
    expect(browser.close.mock.calls.map(([tab]: unknown[]) => tab)).toEqual(['t2', 't3']);
  });

  it('shows only a few when nobody asked for more than to do it', async () => {
    const { table } = await start();
    const many = ids(...Array.from({ length: 200 }, (_, at) => at + 1));
    const { each } = await table(many);
    expect(each).toMatchObject({ of: 200, done: 200, is_only_done: true });
    expect(each?.rows.length).toBeLessThan(100);
    expect((each?.rows.length ?? 0) + (each?.left_out ?? 0)).toBe(200);
    expect((await table(many, { max: 20_000 })).each).toMatchObject({ left_out: 0 });
    const read = await table(many, { steps: ['see:Done'] });
    expect(read.each?.left_out).toBe(0);
    expect(read.each?.is_only_done).toBeUndefined();
  });

  it('does all of them on the page when each one sends something else', async () => {
    let count = 0;
    const {
      table,
      opened,
      sent: quick,
    } = await start(() => sent(close({ all: { done: true, version: `v${++count}` } })));
    const done = await table(ids(1, 2, 3, 4, 5, 6, 7, 8), { steps: ['Done', 'see:Saved'] });
    expect(opened()).toHaveLength(8);
    expect(quick()).toEqual([]);
    expect(done.each).toMatchObject({ of: 8, done: 8 });
    expect(done.notices).toEqual([
      'It did each row on a page, because it sends something else each time.',
    ]);
  });

  it.each<[string, Told, string]>([
    ['more than one thing', { ...sent(), sent: ['r8', 'r9'] }, 'sends several things'],
    [
      'what was there before',
      {
        sent: ['r9'],
        copied: [{ request: 'r9', names: ['title'], isLeftOut: false, way: way(close()) }],
      },
      'what was there before',
    ],
    ['what nobody can take over', { sent: ['r9'] }, 'in other words'],
    [
      'what code of the page has put in',
      { ...sent(), filled: { r9: ['owner'] } },
      'only the page knows what goes in owner',
    ],
    [
      'something else than what it looked for',
      { sent: ['r8'], ways: [way(close())] },
      'in other words',
    ],
  ])('never sends only a part: %s', async (_, told, why) => {
    const { table, opened, sent } = await start(told);
    const done = await table(ids(1, 2, 3, 4, 5, 6));
    expect(opened()).toHaveLength(6);
    expect(sent()).toEqual([]);
    expect(done.notices[0]).toContain(why);
    expect(done.notices[1]).toContain('End with what the page says when it worked');
  });

  it('takes all that was there when each row makes something new', async () => {
    const copied = [{ request: 'r9', names: ['kind'], isLeftOut: false, way: way(close()) }];
    const { table, sent } = await start({ sent: ['r9'], copied });
    await table(ids(1, 2, 3), { new: true });
    expect(sent()).toEqual(['2']);
  });

  describe('when the page fills in something else each time', () => {
    /** Each page begins with another one of these, and sends it along. */
    const labels = (...all: string[]): Told => {
      const colors = [...all];
      return () => {
        const color = colors.shift() ?? 'none';
        const body = { all: { title: '{id}', color } };
        const step = { ...close(body), method: 'POST' as const, address: '/api/labels' };
        return { ...sent(step), began: { r9: ['', `#${color}`] } };
      };
    };

    it('gives all others the same when they are new, and says so', async () => {
      const { table, opened, browser } = await start(labels('1b2c3d', 'ff00aa', '77e0d1'));
      const done = await table(ids(1, 2, 3, 4), { new: true });
      expect(opened()).toEqual(['1', '4']);
      const colors = browser.send.mock.calls.map(([{ body }]) => body);
      expect(colors).toEqual(['2', '3'].map((title) => ({ all: { title, color: '1b2c3d' } })));
      expect(done.notices).toContain(
        'The page makes up another color each time. All those without a page got the same one.',
      );
    });

    it('does each on a page when nobody said that they are new, and says what it is', async () => {
      const colors = ['1b2c3d', 'ff00aa', '77e0d1', '0a0b0c'];
      const { table, sent: quick } = await start(labels(...colors));
      const done = await table(ids(1, 2, 3, 4));
      expect(quick()).toEqual([]);
      expect(done.notices[0]).toContain('because the page makes up another color each time.');
      expect(done.notices[0]).toContain('Then --new makes it quick');
    });

    it.each([
      ['a number that goes up', labels('INV-41', 'INV-42', 'INV-43', 'INV-44')],
      [
        'what the page had nowhere before',
        (values: Row) => ({ ...sent(close({ all: { code: `x${values.id}y` } })), began: {} }),
      ],
    ])('never gives them the same when it is %s', async (_, told) => {
      const { table, sent: quick } = await start(told);
      const done = await table(ids(1, 2, 3, 4), { new: true });
      expect(quick()).toEqual([]);
      expect(done.notices[0]).toContain('because it sends something else each time');
    });
  });

  it('looks at the next one when a number is there twice by chance', async () => {
    const {
      table,
      opened,
      sent: quick,
    } = await start((values) =>
      values.id === '1' ? { sent: ['r9'], unclear: ['"1" is there 2 times.'] } : sent(),
    );
    await table(ids(1, 2, 3, 4, 5));
    expect(opened()).toEqual(['1', '5', '2']);
    expect(quick()).toEqual(['3', '4']);
  });

  it('is not led astray when the first ones have the same number inside of the site by chance', async () => {
    const inside: Row = { 1: '1', 2: '2', 3: '40', 4: '41' };
    const fixed = () => way({ ...close(), address: `/api/tasks/${inside[now]}` });
    let now = '';
    const others: Told[] = [
      // It sends something that the table has no word for,
      (values) =>
        values.id ? { sent: ['r9'], near: near(values) } : { sent: ['r9'], ways: [fixed()] },
      // or nobody can tell what it sends.
      () => ({ sent: ['r9'] }),
    ];
    const near = ({ id = '' }: Row) => {
      now = id;
      return { request: 'r9', has: [], lacks: ['id'], sent: [] };
    };
    for (const other of others) {
      const {
        table,
        opened,
        sent: quick,
      } = await start((values) => {
        const isSame = values.id ? inside[values.id] === values.id : false;
        return isSame || typeof other !== 'function' ? sent() : other(values);
      });
      await table(ids(1, 2, 3, 4));
      expect(quick()).toEqual([]);
      expect(opened()).toHaveLength(4);
    }
  });

  it('only changes without a page what it has seen change', async () => {
    const steps = ['Words={words}', 'Done'];
    const same = await start();
    await same.table('id,words\n1,Tea\n2,Milk\n3,Milk\n4,Tea\n5,Milk\n6,Tea', { steps });
    // Number 2 is the first with other words.
    expect(same.opened()).toEqual(['1', '6', '2']);
    expect(same.sent()).toEqual(['3', '4', '5']);

    const other = await start(({ words }) => sent(close({ all: { text: words === 'Tea' } })));
    await other.table('id,words\n1,Tea\n2,Milk\n3,Milk\n4,Tea\n5,Milk\n6,Tea', { steps });
    expect(other.opened()).toEqual(['1', '6', '2', '3', '4', '5']);
    expect(other.sent()).toEqual([]);
  });

  it('learns what a site has other words for, one by one', async () => {
    const numbers: Row = { Low: '1', High: '3' };
    let word = '';
    const {
      table,
      opened,
      sent: quick,
      browser,
    } = await start((values) => {
      const { priority } = values;
      if (!priority) return sent(close({ all: { priority: { number: numbers[word] ?? '' } } }));
      word = priority;
      return { sent: ['r9'], near: { request: 'r9', has: ['id'], lacks: ['priority'], sent: [] } };
    });
    const rows = ['Low', 'High', 'Low', 'Low', 'High', ...Array(9).fill('Low'), 'High', 'None'];
    await table(`id,priority\n${rows.map((one, at) => `${at + 1},${one}`).join('\n')}`, {
      steps: ['Priority={priority}', 'see:Saved'],
    });
    // Two with "Low" and two with "High" on the page, and the one that is like no other.
    expect(opened()).toEqual(['1', '16', '2', '3', '5']);
    expect(quick()).toHaveLength(11);
    const bodyOf = (id: string) =>
      browser.send.mock.calls.find(([{ address }]) => address.endsWith(`/${id}`))?.[0].body;
    expect(bodyOf('4')).toEqual({ all: { priority: { number: '1' } } });
    expect(bodyOf('15')).toEqual({ all: { priority: { number: '3' } } });
  });

  it('does one with an empty cell on the page, because only the page knows what that means', async () => {
    const { table, opened, sent } = await start();
    const steps = ['Words={words}', 'Done'];
    await table('id,words\n1,a\n2,b\n3,\n4,d\n5,', { steps });
    expect(opened()).toEqual(['1', '4', '3', '5']);
    expect(sent()).toEqual(['2']);
  });

  describe('with a form that its page has to give', () => {
    const origin = 'https://todo.example.com';
    /** What is in the form of each task before anyone does something. */
    const levels: Row = { 1: 'low', 2: 'high', 3: 'low', 4: 'low', 5: 'low', 6: 'low' };
    const form = (all: Record<string, string>): Sent => ({
      ...{ written: 'form', of: { all }, rest: { page: '/tasks/{id}' } },
    });
    /** Each step picks "low", and where it was low already, nobody can see that. */
    async function forms(after: (id: string) => string, answer?: (id: string) => object) {
      const told = ({ id = '' }: Row): Partial<WorkedOut> => {
        const isLow = levels[id] === 'low';
        const body = form({ ...(!isLow && { level: 'low' }), press: 'save' });
        const kept = { r9: { title: `Task ${id}`, ...(isLow && { level: 'low' }) } };
        return { ...sent({ ...close(), method: 'POST', body }), kept };
      };
      const made = await start(told);
      const { browser, pages } = made;
      browser.landed.mockImplementation(async (tab) => {
        const id = pages.get(tab)?.split('/').at(-1) ?? '';
        return { url: origin + after(id), isSeen: true };
      });
      browser.send.mockImplementation(async ({ address }, { same = {} } = {}) => {
        const { level }: Row = same;
        const id = address.split('/').at(-1) ?? '';
        const page = { url: address, status: 200, values: {}, rows: [], missing: {} };
        if (level && level !== levels[id]) return { ...page, isOther: true };
        const landed = { url: origin + after(id), isSeen: true };
        return { ...page, instead: 'Task', landed, ...answer?.(id) };
      });
      return made;
    }

    it('does one on the page when something else was in it, and then knows more', async () => {
      const { table, opened, browser } = await forms((id) => `/done/${id}`);
      const done = await table(ids(1, 2, 3, 4, 5, 6));
      expect(done).toMatchObject({ problems: [], each: { of: 6, done: 6 } });
      expect(opened()).toEqual(['1', '6', '2']);
      const bodies = browser.send.mock.calls.map(([{ body }]) => JSON.stringify(body));
      // What nobody saw at first is said from then on.
      expect(bodies[0]).not.toContain('"level"');
      expect(bodies.slice(1)).toHaveLength(3);
      for (const body of bodies.slice(1)) expect(body).toContain('"level":"low"');
      expect(done.each?.rows.at(-2)).toEqual({ id: '5', answer: '/done/5' });
    });

    it('says so when it only leads to the same place, and nobody looks', async () => {
      const after = (id: string) => `/done/${id}`;
      const said = async (how: object, steps = ['Done']) => {
        const landed = (id: string) => ({
          landed: { url: origin + after(id), isSeen: true, ...how },
        });
        const { table } = await forms(after, landed);
        const done = await table(ids(1, 3, 4, 5, 6), { steps });
        expect(done).toMatchObject({ problems: [], each: { of: 5, done: 5 } });
        return done.notices.join('\n');
      };
      const nobody = 'No step looks at what came of it';
      expect(await said({})).toContain(nobody);
      // These show what was sent.
      expect(await said({ isKept: true })).not.toContain(nobody);
      expect(await said({ isThere: true })).not.toContain(nobody);
      expect(await said({}, ['Done', 'see:Saved'])).not.toContain(nobody);
    });

    it('says which one came of it, also when only the end of its address has that', async () => {
      const { table } = await forms((id) => `/show?id=${id}&state=new`);
      const done = await table(ids(1, 2, 3, 4, 5, 6));
      expect(done.each?.rows.at(-2)).toEqual({ id: '5', answer: '/show?id=5&state=new' });
    });

    it.each<[string, object]>([
      [
        'the page does not say that it worked',
        { landed: { url: `${origin}/done/2`, isSeen: false } },
      ],
      ['it leads to another kind of place', { landed: { url: `${origin}/login`, isSeen: true } }],
      ['it leads back to the form', { landed: { url: `${origin}/tasks/2`, isSeen: true } }],
      ['it shows the form again', { landed: undefined }],
    ])('does not go on like that when %s', async (_, answer) => {
      const { table, opened, browser } = await forms(
        (id) => `/done/${id}`,
        () => answer,
      );
      levels[2] = 'low';
      const done = await table(ids(1, 2, 3, 4, 5, 6));
      levels[2] = 'high';
      // That one may be done, so it is not done again. And the others go where one can see if it worked.
      expect(browser.send).toHaveBeenCalledTimes(1);
      expect(opened()).toEqual(['1', '6', '3', '4', '5']);
      expect(done).toMatchObject({ problems: [{ name: 'row 2 (id=2)' }], not_done: [] });
      expect(done.notices.join()).toContain('nobody could tell if it worked');
    });

    it('takes it for done when what was sent is on the page that it leads to', async () => {
      const levelled = levels[2];
      levels[2] = 'low';
      // A site says "Saved" once, and with a few at the same time another one got that.
      const { table, opened, browser } = await forms(
        (id) => `/board/${id}`,
        (id) => ({
          landed: { url: `${origin}/board/${id}`, isSeen: id === '2', isThere: id !== '5' },
        }),
      );
      const rows = ['id,title', ...[1, 2, 3, 4, 5, 6].map((id) => `${id},Tea ${id}`)].join('\n');
      const steps = ['Title={title}', 'Done', 'see:Saved'];
      const done = await table(rows, { steps });
      levels[2] = levelled ?? '';
      expect(opened()).toEqual(['1', '6']);
      const hows = browser.send.mock.calls.map((all: unknown[]) => all[1] as Judging);
      expect(hows.map(({ sent }) => sent)).toEqual(
        ['Tea 2', 'Tea 3', 'Tea 4', 'Tea 5'].map((one) => [one]),
      );
      expect(done.each).toMatchObject({ of: 6, done: 5 });
      expect(done.problems).toMatchObject([{ name: 'row 5 (id=5 title="Tea 5")' }]);
    });

    it('goes on with pages when the form never says what was sent', async () => {
      const after = (id: string) => `/tasks/${id}?ok`;
      // It writes some of it in another way, like 1,200 for 1200.
      const { table, opened, browser } = await forms(after, (id) => ({
        landed: { url: origin + after(id), isSeen: true, isKept: false },
      }));
      const done = await table(ids(1, 3, 4, 5, 6), { steps: ['Done', 'see:Saved'] });
      // The first one was alone, so the words on the page were about that one.
      expect(browser.send).toHaveBeenCalledTimes(1);
      expect(done).toMatchObject({ problems: [], each: { of: 5, done: 5 } });
      expect(opened()).toEqual(['1', '6', '4', '5']);
      expect(done.notices.join()).toContain('nobody could tell if it worked');
    });

    it('believes what is in the form when that leads back to itself, and not the words on it', async () => {
      const after = (id: string) => `/tasks/${id}?ok`;
      const { table, opened } = await forms(after, (id) => ({
        // Another one got the words of 4, and 5 got those of another one.
        landed: { url: origin + after(id), isSeen: id !== '4', isKept: id !== '5' },
      }));
      const done = await table(ids(1, 3, 4, 5, 6));
      expect(opened()).toEqual(['1', '6']);
      expect(done.each).toMatchObject({ of: 5, done: 4 });
      expect(done.problems).toMatchObject([{ name: 'row 4 (id=5)' }]);
      expect(done.problems[0]?.problem).toContain('does not say if it worked');
    });
  });

  describe('when a piece of a page comes back', () => {
    const origin = 'https://todo.example.com';
    const piece = (words: string) => ({ url: origin, isSeen: false, words: words.split(' ') });
    async function pieces(first: string | undefined, then: (id: string) => string) {
      const made = await start(undefined, (id) => ({
        ...{ made: undefined, instead: then(id), landed: piece(then(id)) },
      }));
      made.browser.landed.mockImplementation(async () => (first ? piece(first) : undefined));
      return made;
    }

    it('knows that it worked when it says nothing new', async () => {
      const { table, opened } = await pieces('tea is saved now', () => 'mugs is saved');
      const done = await table('id,words\n1,Tea\n2,Mugs\n3,A lamp\n4,Mugs', {
        steps: ['Words={words}'],
      });
      expect(opened()).toEqual(['1', '4']);
      expect(done).toMatchObject({ problems: [], each: { of: 4, done: 4 } });
      expect(done.notices.join()).not.toContain('says');
    });

    it.each([
      ['it has other words in it', 'this is saved', 'this is not saved'],
      ['nobody saw what came back before', undefined, 'this is saved'],
    ])('looks at the page when %s', async (_, first, then) => {
      const { table, opened, browser } = await pieces(first, () => then);
      const done = await table(ids(1, 2, 3, 4, 5));
      expect(browser.send).toHaveBeenCalledTimes(1);
      expect(opened()).toEqual(['1', '5', '3', '4']);
      expect(done.problems).toMatchObject([{ name: 'row 2 (id=2)' }]);
      expect(done.problems[0]?.problem).toContain('does not say if it worked');
    });
  });

  it('goes back to the page when the site does not take it without one', async () => {
    const { table, opened, sent, browser } = await start(undefined, () => ({ status: 403 }));
    const done = await table(ids(1, 2, 3, 4, 5));
    // That was a plain no, so nothing was done, and it can be done on the page.
    expect(sent()).toEqual(['2']);
    expect(opened()).toEqual(['1', '5', '2', '3', '4']);
    expect(done).toMatchObject({ problems: [], each: { of: 5, done: 5 } });
    expect(done.notices.join()).toContain('the site does not take it without one');
    expect(browser.close).toHaveBeenCalledTimes(5);
  });

  it('never does again what may be done', async () => {
    const { table, opened, sent } = await start(undefined, () => ({ status: 502 }));
    const done = await table(ids(1, 2, 3, 4, 5));
    expect(opened()).toEqual(['1', '5']);
    expect(sent()).toEqual(['2']);
    expect(done.problems).toMatchObject([{ name: 'row 2 (id=2)' }]);
    expect(done.not_done).toEqual(['rows 3-4']);
    expect(done.each).toMatchObject({ of: 5, done: 2 });
  });

  it('says which ones the site does not want, once it knows that it works', async () => {
    const answer = (id: string) => (id === '5' ? { status: 422, instead: 'Too late' } : {});
    const { table, opened, sent } = await start(undefined, answer);
    const done = await table(ids(3, 4, 6, 5, 7));
    expect(opened()).toEqual(['3', '7']);
    expect(sent()).toEqual(['4', '6', '5']);
    expect(done.each).toMatchObject({ of: 5, done: 4 });
    expect(done.problems[0]).toMatchObject({ name: 'row 4 (id=5)' });
    expect(done.problems[0]?.problem).toContain('Too late');
  });

  it('stops at the first when that does not work, and leaves its tab open', async () => {
    const { table, opened, browser } = await start();
    browser.find.mockResolvedValue({ close: ['button "Finish"'] });
    const done = await table(ids(1, 2, 3));
    expect(opened()).toEqual(['1']);
    expect(done).toMatchObject({ tab: 't2', not_done: ['Done'] });
    expect(done.problems[0]?.problem).toContain('the first of 3, so the others were not tried');
    expect(browser.close).not.toHaveBeenCalled();
  });

  it('goes on after one that gets stuck, but not when all of them do', async () => {
    const { table, browser, opened, pages } = await start({ sent: ['r8', 'r9'] });
    const stuckAt = (...ids: number[]) =>
      browser.find.mockImplementation((async (tab: string) => {
        const id = Number(pages.get(tab)?.split('/').at(-1));
        return ids.includes(id) ? { close: [] } : { ref: 'e1', is: 'button' };
      }) as typeof browser.find);
    const many = Array.from({ length: 40 }, (_, at) => at + 1);
    stuckAt(3, 9);
    expect((await table(ids(...many))).each).toMatchObject({ of: 40, done: 38 });
    browser.open.mockClear();
    stuckAt(...many.slice(1));
    const done = await table(ids(...many));
    expect(opened().length).toBeLessThan(12);
    expect(done.not_done[0]).toMatch(/^rows \d+-39$/);
  });

  it('begins each one where the first one began, also in a tab', async () => {
    const { table, browser, opened, sent: quick } = await start();
    browser.requests.mockResolvedValue([
      { request: 'r1', method: 'POST', url: '', type: 'fetch', status: 200 },
    ]);
    browser.workOut.mockImplementation(async (tab) => ({
      ...{ url: 'https://todo.example.com/', notices: [], refused: [], unclear: [], silent: [] },
      // That was there before.
      ...{ copied: [], ways: [way(close())], sent: tab === 't1' ? ['r1', 'r9'] : ['r9'] },
    }));
    await table('words\nTea\nMilk\nSalt', { tab: 't1', steps: ['Words={words}', 'Done'] });
    expect(browser.look).toHaveBeenCalledWith('t1');
    expect(opened()).toEqual(['']);
    expect(quick()).toHaveLength(1);
    expect(browser.close.mock.calls).toEqual([['t2']]);
  });

  it('makes new ones in the order of the table', async () => {
    const step = { ...close({ all: { title: '{title}' } }), address: '/api/tasks' };
    const { table, browser } = await start(sent(step));
    browser.requestOf.mockResolvedValue({ body: '{"id":1}' } as never);
    const steps = ['Words={title}', 'Done'];
    await table('title\n5\n6\n7\n900', { tab: 'todo.example.com/new', steps });
    const made = browser.send.mock.calls.map(([{ body }]) => (body as { all?: Row }).all);
    expect(made).toEqual([{ title: '7' }, { title: '900' }]);
  });

  it('compares what it need not type with what the site says', async () => {
    const { table } = await start(undefined, (id) => ({
      made: { answer: `id ${id}`, title: 'Tea' },
    }));
    const done = await table('ID,Title\n1,Tea\n2,Tea\n3,Milk\n4,Tea', {
      steps: ['Done', 'see:Saved'],
    });
    expect(done.notices.join()).toContain('In row 3, the site has another Title than the table.');
  });

  it('keeps a secret on the page', async () => {
    const { table, sent, opened } = await start();
    await table(ids(1, 2, 3), { steps: ['Words=[secret: shop]', 'Done'] });
    expect(opened()).toHaveLength(3);
    expect(sent()).toEqual([]);
  });

  it('does only the rows that it should', async () => {
    const { table, opened } = await start();
    expect(await table(ids(1, 2, 3, 4), { rows: '2,4' })).toMatchObject({ each: { of: 2 } });
    expect(opened()).toEqual(['2', '4']);
  });

  it.each<[string, string, object]>([
    [
      'Say where what is in the table goes, like "Title={title}". The table has {id}',
      ids(1),
      { tab: 't1' },
    ],
    ['Nothing in the table is called {id}. The table has {due_date}', 'Due date\n1', {}],
    ['Row 2: id can\'t be ".."', ids(1, '..'), {}],
    ["can't be done for a table", ids(1), { steps: ['drag:Tea {id}=Done'] }],
    ['There are no rows in that table.', 'id', {}],
  ])('says what is wrong before anything is done: %s', async (problem, each, more) => {
    const { table, browser } = await start();
    await expect(table(each, more)).rejects.toThrow(problem);
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('wants a table for what is only for a table', async () => {
    const { matcha } = await start();
    const input = { tab: 't1', steps: ['Done'] };
    await expect(matcha.call(agent, 'do', { ...input, rows: '2-' })).rejects.toThrow(
      '--rows is for a table',
    );
    await expect(matcha.call(agent, 'do', { ...input, new: true })).rejects.toThrow(
      '--new is for a table',
    );
  });
});
