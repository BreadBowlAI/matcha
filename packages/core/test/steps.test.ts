import { type Action, type ForPage, MatchaError } from '@matcha/protocol';
import { describe, expect, it, vi } from 'vitest';
import { BOT_CHECK } from '../src/bots.ts';
import { doSteps } from '../src/do.ts';
import type { Use } from '../src/names.ts';
import type { Runner, Target } from '../src/ports.ts';
import { readSteps } from '../src/steps.ts';
import { agent, setup } from './setup.ts';

/** A page where things are known by name. It writes down what is done to them. */
function page(things: Record<string, Target | (() => Target)>, more: string[] = []) {
  const text = 'Total $7';
  const done: string[] = [];
  const info = { tab: 't1', url: 'https://shop.example.com/', title: 'Shop' };
  let isNew = false;
  let isDead = false;
  let { tab } = info;
  let next = tab;
  const look = async () => ({
    ...{ ...info, tab, hidden: [], notices: [] },
    lines: ['heading "Shop"', ...done.map((one) => `did "${one}"`), ...more, `"${text}"`],
  });
  const runner = {
    look: vi.fn(look),
    open: vi.fn(look),
    find: vi.fn(async (_tab: string, name: string, use: Use): Promise<Target> => {
      const thing = things[`${name}, to ${use}`] ?? things[name];
      return (typeof thing === 'function' ? thing() : thing) ?? { close: [] };
    }),
    act: vi.fn(async (_tab: string, action: Action, _more?: { quick?: boolean }) => {
      tab = next;
      const { do: what, ...rest } = action;
      done.push([what, ...Object.values(rest).filter((one) => one !== false)].join(' '));
      const lines = isNew ? (await look()).lines : undefined;
      const now = isDead ? [] : [`+ did "${done.at(-1)}"`];
      const change = { added: now, gone: [], now, hidden: [], notices: [] };
      return { ...info, tab, ...change, ...(lines && { lines }) };
    }),
    wait: vi.fn(async (_tab: string, wanted: string) => ({
      ...info,
      found: text.toLowerCase().includes(wanted.toLowerCase()),
    })),
    settle: vi.fn(async () => {}),
    upload: vi.fn(async (_tab: string, place: string, [file]: ForPage[]) => {
      if (!things[place]) throw new MatchaError('NOT_FOUND', `No ${place} here.`);
      done.push(`upload ${place} ${file?.name}`);
      const now = [`+ has ${file?.name}`];
      return { ...info, tab, added: now, gone: [], now, hidden: [], notices: [] };
    }),
  };
  const files: ForPage[] = [];
  const at = (tab: string, ...steps: string[]) =>
    doSteps(runner as unknown as Runner, { tab, steps, files, seconds: 0 });
  const run = (...steps: string[]) => at('t1', ...steps);
  const leads = (to = tab) => {
    isNew = true;
    next = to;
  };
  const dies = () => {
    isDead = true;
  };
  return { done, runner, files, at, run, leads, dies };
}

const button = (ref: string): Target => ({ ref, is: 'button' });

describe('reading steps', () => {
  it('knows each kind', () => {
    expect(
      readSteps([
        ...['Log in', 'Note=a = b', 'key:Enter', 'see: Total', 'Empty=', 'go:/cart'],
        ...['drag:Buy tea = Done', 'drag:at:1,2=at:3,4=at:5,6'],
      ]),
    ).toEqual([
      { do: 'click', name: 'Log in' },
      { do: 'set', name: 'Note', value: 'a = b' },
      { do: 'key', key: 'Enter' },
      { do: 'see', text: 'Total' },
      { do: 'set', name: 'Empty', value: '' },
      { do: 'go', address: '/cart' },
      { do: 'drag', along: ['Buy tea', 'Done'] },
      { do: 'drag', along: ['at:1,2', 'at:3,4', 'at:5,6'] },
    ]);
  });

  it.each([
    ['=ada'],
    [''],
    ['key:Control+V'],
    ['key:'],
    ['see:'],
    ['go: '],
    ['file:cv.pdf'],
    ['drag:Card'],
    ['drag:=Done'],
  ])('refuses %j', (word) => {
    expect(() => readSteps([word])).toThrow(MatchaError);
  });

  it('puts each file with its own step', () => {
    const [cv, letter] = ['cv.pdf', 'letter.pdf'].map((name) => ({ name, data: '' }));
    const words = ['file:Resume=cv.pdf', 'Name=Ada', 'file:Cover letter=letter.pdf'];
    expect(readSteps(words, [cv, letter] as ForPage[])).toEqual([
      { do: 'give', name: 'Resume', file: cv },
      { do: 'set', name: 'Name', value: 'Ada' },
      { do: 'give', name: 'Cover letter', file: letter },
    ]);
    expect(() => readSteps(words, [cv] as ForPage[])).toThrow('The file for "file:Cover letter');
    expect(() => readSteps(['Name=Ada'], [cv] as ForPage[])).toThrow('more files than steps');
  });
});

describe('pointing', () => {
  it('presses a place in the window', async () => {
    const { done, runner, run } = page({});
    expect(await run('at:120,80')).toMatchObject({ did: ['at:120,80'], problems: [] });
    expect(done).toHaveLength(1);
    expect(runner.find).not.toHaveBeenCalled();
    const [, action] = runner.act.mock.lastCall ?? [];
    expect(action).toEqual({ do: 'point', at: { x: 120, y: 80 } });
  });

  it('drags by name, also to what is only words', async () => {
    const things = { 'Buy tea': { ref: 'e3', is: 'button' } as Target };
    const { runner, run } = page({ ...things, Done: { close: [], words: 'e9' } });
    expect((await run('drag:Buy tea=Done=at:7,8')).did).toEqual(['drag:Buy tea=Done=at:7,8']);
    const [, action] = runner.act.mock.lastCall ?? [];
    expect(action).toEqual({ do: 'drag', along: ['e3', 'e9', { x: 7, y: 8 }] });
  });

  it('drags nothing when one of them is not there', async () => {
    const { done, run } = page({ 'Buy tea': button('e3') });
    expect(await run('drag:Buy tea=Done', 'Save')).toMatchObject({
      problems: [{ problem: expect.stringContaining('Nothing to press here is called "Done"') }],
      not_done: ['drag:Buy tea=Done', 'Save'],
    });
    expect(done).toEqual([]);
  });
});

describe('doing steps', () => {
  it('does each thing the way it works, in order', async () => {
    const { done, run } = page({
      Name: { ref: 'e1', is: 'field' },
      Country: { ref: 'e2', is: 'list' },
      'I agree': () => ({ ref: 'e3', is: done.includes('click e3') ? 'on' : 'off' }),
      News: { ref: 'e4', is: 'on' },
      Mail: () => ({ ref: 'e5', is: done.includes('click e5') ? 'off' : 'on' }),
      Continue: button('e6'),
    });
    const steps = ['Name=Ada', 'Country=Norway', 'I agree=on', 'News=on', 'Mail=off'];
    const { did, problems, not_done, now } = await run(...steps, 'key:Tab', 'Continue');
    // What is so already stays untouched.
    expect(done.slice(0, 3)).toEqual(['type e1 Ada', 'choose e2 Norway', 'click e3']);
    expect(done.slice(3)).toEqual(['click e5', 'press Tab', 'click e6']);
    expect(did).toEqual(['Name', 'Country', 'I agree', 'News', 'Mail', 'Tab', 'Continue']);
    expect({ problems, not_done }).toEqual({ problems: [], not_done: [] });
    expect(now.match(/^\+ /gm)).toHaveLength(6);
  });

  it('stops when the browser does not send a form, and says why', async () => {
    const { runner, run } = page({ Save: button('e1'), Next: button('e2') });
    const { act } = runner;
    const why = 'The browser did not send this, because of the textbox "Color": It is empty.';
    const change = await act('t1', { do: 'click', ref: 'e1' });
    act.mockResolvedValueOnce({ ...change, refused: why } as typeof change);
    expect(await run('Save', 'see:Saved', 'Next')).toMatchObject({
      ...{ did: [], problems: [{ problem: why }], not_done: ['Save', 'see:Saved', 'Next'] },
    });
    expect(runner.wait).not.toHaveBeenCalled();
  });

  it('waits once for a whole form, right before the first press', async () => {
    const { done, run, runner } = page({
      Name: { ref: 'e1', is: 'field' },
      Country: { ref: 'e2', is: 'list', picked: ['Norway'] },
      News: () => ({ ref: 'e3', is: done.includes('click e3') ? 'on' : 'off' }),
      Continue: button('e4'),
    });
    runner.settle.mockImplementation(async () => void done.push('wait'));
    await run('Country=Norway', 'News=on', 'Name=Ada', 'Continue', 'see:Total');
    expect(done).toEqual(['choose e2 Norway', 'click e3', 'type e1 Ada', 'wait', 'click e4']);
    expect(runner.act.mock.calls.map(([, , more]) => more?.quick)).toEqual([
      ...[true, true, true],
      // After a press nobody can tell what is still the old page.
      undefined,
    ]);
    // Words change no other field. And what is read next must not be the old answer.
    done.length = 0;
    runner.act.mockClear();
    await run('Name=Ada', 'Continue');
    await run('Country=Norway', 'see:Total');
    expect(done).toEqual(['type e1 Ada', 'click e4', 'choose e2 Norway']);
    expect(runner.act.mock.calls.map(([, , more]) => more?.quick)).toEqual([
      true,
      undefined,
      false,
    ]);
  });

  it('picks several in one list, and takes one away', async () => {
    /** Pressing it turns it around, and leaves the others as they are. */
    const option = (ref: string, wasOn: boolean) => (): Target => {
      const isTurned = done.filter((one) => one === `click ${ref}`).length % 2 === 1;
      return { ref, is: isTurned === wasOn ? 'off' : 'on' };
    };
    const { done, run } = page({
      'Norway, to click': option('e1', false),
      'Peru, to click': option('e2', true),
      'Fiji, to click': option('e3', true),
    });
    expect((await run('Norway=on', 'Peru=on', 'Fiji=off')).problems).toEqual([]);
    expect(done).toEqual(['click e1', 'click e3']);
    expect((await run('Norway=yes')).problems).toEqual([
      { name: 'Norway', problem: '"Norway" can only be on or off.' },
    ]);
  });

  it('takes a "=" that belongs to the name for no part of the value', async () => {
    const x: Target = { ref: 'e1', is: 'field' };
    const cell: Target = { ref: 'e2', is: 'field' };
    const { done, run } = page({ x, 'x =': x, Cell: cell, e1: x, Go: button('e3') });
    await run('x ==38', 'x = =38', 'x=38', 'x ===38', 'Cell==SUM(A1)', 'e1==38', 'Go');
    expect(done).toEqual([
      ...['type e1 38', 'type e1 38', 'type e1 38', 'type e1 =38'],
      ...['type e2 =SUM(A1)', 'type e1 =38', 'click e3'],
    ]);
  });

  /** A form where another country empties the rest, as often as it is told to. */
  function address(times: number) {
    const now = { state: 'None', town: '' };
    const form = page({
      Country: { ref: 'e1', is: 'list', picked: ['USA'] },
      State: () => ({ ref: 'e2', is: 'list', picked: [now.state] }),
      Town: () => ({ ref: 'e3', is: 'field', isEmpty: now.town === '' }),
      Send: button('e4'),
    });
    const { act } = form.runner;
    const usual = act.getMockImplementation();
    act.mockImplementation(async (tab, action) => {
      if (action.do === 'choose' && action.ref === 'e2') now.state = `${action.option} (3 left)`;
      if (action.do === 'type') now.town = action.text;
      return (usual as NonNullable<typeof usual>)(tab, action);
    });
    let left = times;
    form.runner.settle.mockImplementation(async () => {
      if (left-- > 0) Object.assign(now, { state: 'None', town: '' });
    });
    return { ...form, now };
  }
  const steps = ['Country=USA', 'State=Texas', 'Town=Waco', 'Send'];

  it('puts right what the page changed in other fields', async () => {
    const { done, run, now } = address(1);
    const { did, problems } = await run(...steps);
    expect(done.slice(3)).toEqual(['choose e2 Texas', 'type e3 Waco', 'click e4']);
    expect({ did, problems }).toEqual({ did: ['Country', 'State', 'Town', 'Send'], problems: [] });
    expect(now).toEqual({ state: 'Texas (3 left)', town: 'Waco' });
    // Also when no press comes after it.
    const form = address(1);
    await form.run(...steps.slice(0, 3));
    expect(form.now).toEqual({ state: 'Texas (3 left)', town: 'Waco' });
  });

  it('does not press when a field does not stay as it was filled in', async () => {
    const { done, run, runner, now } = address(1);
    const usual = runner.act.getMockImplementation() as NonNullable<
      ReturnType<typeof runner.act.getMockImplementation>
    >;
    runner.act.mockImplementation(async (tab, action) => {
      const change = await usual(tab, action);
      if (done.length > 3) now.state = 'None';
      return change;
    });
    expect(await run(...steps)).toMatchObject({
      did: ['Country', 'State', 'Town'],
      problems: [{ name: 'Send', problem: expect.stringContaining('"State" does not stay as f') }],
      not_done: ['Send'],
    });
    expect(done).not.toContain('click e4');
  });

  it('leaves alone what a page writes in its own way, and fields that went away', async () => {
    const { done, run } = page({
      Kind: { ref: 'e1', is: 'list', picked: ['Company'] },
      Price: { ref: 'e2', is: 'field', isEmpty: false },
      Note: { ref: 'e3', is: 'field', isEmpty: true },
      Born: () => (done.length > 3 ? { close: [] } : { ref: 'e4', is: 'field' }),
      Send: button('e5'),
    });
    const { problems } = await run('Born=1990', 'Kind=Company', 'Price=5000', 'Note=', 'Send');
    expect(problems).toEqual([]);
    expect(done).toHaveLength(5);
  });

  it('waits for what may change a secret, before that goes in', async () => {
    const { matcha, browsers } = setup();
    const steps = ['Kind=Company', 'Word=[secret: shop]', 'Go'];
    await matcha.call(agent, 'do', { tab: 't1', steps });
    const { settle, fill } = browsers[0] ?? {};
    expect(settle).toHaveBeenCalledOnce();
    const [settled = Infinity] = settle?.mock.invocationCallOrder ?? [];
    expect(settled).toBeLessThan(fill?.mock.invocationCallOrder[0] ?? 0);
  });

  it('gives a file, and waits for its place if that is not there yet', async () => {
    const things: Record<string, Target> = { Resume: button('e1'), Continue: button('e2') };
    const { done, files, run, runner } = page(things);
    files.push({ name: 'cv.pdf', data: '' });
    expect(await run('file:Resume=cv.pdf', 'Continue')).toMatchObject({
      ...{ did: ['Resume', 'Continue'], problems: [], not_done: [] },
      now: expect.stringContaining('upload Resume cv.pdf'),
    });
    expect(done).toEqual(['upload Resume cv.pdf', 'click e2']);
    delete things.Resume;
    runner.wait.mockImplementationOnce(async () => {
      things.Resume = button('e3');
      return { tab: 't1', url: '', title: '', found: true };
    });
    expect((await run('file:Resume=cv.pdf')).did).toEqual(['Resume']);
    delete things.Resume;
    const { problems, not_done } = await run('file:Resume=cv.pdf', 'Continue');
    expect(problems).toEqual([{ name: 'Resume', problem: 'No Resume here.' }]);
    expect(not_done).toEqual(['file:Resume=cv.pdf', 'Continue']);
  });

  it('picks from groups, and from lists that the site made itself', async () => {
    const { done, run } = page({
      'Size > Large': () => ({ ref: 'e1', is: done.includes('click e1') ? 'on' : 'off' }),
      'Speed > Fast': { ref: 'e2', is: 'on' },
      Colour: button('e3'),
      'Shape, to click': { ref: 'e5', is: 'menu' },
      'Delete, to click': button('e7'),
    });
    await run('Size=Large', 'Speed=Fast', 'Colour=Green', 'Shape=Round');
    expect(done).toEqual(['click e1', 'choose e3 Green', 'choose e5 Round']);
    // Pressing a button only to see if it opens a list could do anything.
    const { problems } = await run('Delete=Green');
    expect(problems[0]?.problem).toContain('take two steps: "Delete" "Green"');
    expect(done).toHaveLength(3);
  });

  it('says what else could be meant when something is not there', async () => {
    const { run } = page({
      Search: { close: [], buttons: ['Search all teas'] },
      Town: { close: ['Your town'] },
      Shop: { close: [], fields: ['Your town', 'Note'] },
      Cup: { close: [], fields: [] },
      'Find, to set': { close: ['Find a shop'] },
      'Find, to click': button('e9'),
      '(#town)': { close: [], fields: ['Your town'] },
    });
    for (const [step, problem] of [
      ['Search=tea', 'To press there is "Search all teas", and that may open one.'],
      ['Town=Oslo', 'These come close: "Your town".'],
      ['Shop=Oslo', 'No field here is called "Shop". The fields here: "Your town", "Note".'],
      ['Cup=small', 'There is no field here.'],
      ['Find=tea', '"Find" is something to press, not a field. These fields come close: "Find a'],
      ['(#town)=Oslo', 'CSS is only to read, with get. The fields here: "Your town".'],
    ] as const) {
      expect((await run(step)).problems[0]?.problem, step).toContain(problem);
    }
  });

  it('calls things in errors what they were called', async () => {
    const { run, runner } = page({ Colour: { ref: 'e3', is: 'menu' }, e4: button('e4') });
    const wrong = new MatchaError('BAD_INPUT', 'e3 is covered by "e31". Could not use e3.');
    runner.act.mockRejectedValueOnce(wrong);
    expect((await run('Colour=Green')).problems).toEqual([
      { name: 'Colour', problem: '"Colour" is covered by "e31". Could not use "Colour".' },
    ]);
    runner.act.mockRejectedValueOnce(new MatchaError('BAD_INPUT', 'Could not use e4.'));
    expect((await run('e4')).problems).toEqual([{ name: 'e4', problem: 'Could not use e4.' }]);
  });

  it('stops at the first that does not work, and says what is left', async () => {
    const { done, run } = page({ Name: { ref: 'e1', is: 'field' }, Send: button('e2') });
    expect(await run('Name=Ada', 'Town=Oslo', 'Send')).toMatchObject({
      did: ['Name'],
      problems: [{ name: 'Town', problem: 'No field here is called "Town".' }],
      not_done: ['Town=Oslo', 'Send'],
      // So the agent can see what it is called.
      page: expect.stringContaining('heading "Shop"'),
    });
    expect(done).toEqual(['type e1 Ada']);
  });

  it.each<[string, Target, string]>([
    [
      'Add',
      { many: ['Pot > Add', 'Tin > Add'], refs: ['e1', 'e2'] },
      '2 things here are called "Add". Say which one',
    ],
    ['Send', { off: true }, '"Send" is there, but it can\'t be used right now'],
    ['Delete', { close: ['Delete account'] }, 'These come close: "Delete account".'],
  ])('never guesses: %s', async (name, target, problem) => {
    const { done, run } = page({ [name]: target });
    const { problems } = await run(name);
    expect(problems).toEqual([{ name, problem: expect.stringContaining(problem) }]);
    expect(done).toEqual([]);
  });

  it('does not wait for a field on a page where nothing happens any more', async () => {
    const { run, runner } = page({ Nmae: { close: ['Name'], isStill: true } });
    const { problems } = await run('Nmae=Ada');
    expect(problems).toEqual([{ name: 'Nmae', problem: expect.stringContaining('"Name"') }]);
    expect(runner.find).toHaveBeenCalledTimes(3);
  });

  it('goes on in the tab that a click opened, and says what it used', async () => {
    const { run, runner, leads } = page({
      Book: button('e1'),
      Name: { ref: 'e2', is: 'field', as: 'Name as on your card' },
    });
    leads('t2');
    const { tab, did } = await run('Book', 'Name=Ada');
    expect(tab).toBe('t2');
    expect(did).toEqual(['Book', 'Name ("Name as on your card" here)']);
    expect(runner.act.mock.calls.map(([where]) => where)).toEqual(['t1', 't2']);
  });

  it('says which choices a group has', async () => {
    const { run } = page({ Size: { close: [], choices: ['Small', 'Large'] } });
    expect((await run('Size=Huge')).problems[0]?.problem).toBe(
      '"Size" is a group, and that is not one of its choices. It has: "Small", "Large".',
    );
  });

  it('only turns things on and off that can be', async () => {
    const { run } = page({ News: { ref: 'e1', is: 'on' } });
    expect((await run('News=maybe')).problems[0]?.problem).toContain('on or off');
  });

  it('says when something to see was there before the press too', async () => {
    const { run, at } = page({ Save: button('e1') });
    const note = 'it was there before the last press too';
    expect((await run('Save', 'see:Total')).did).toEqual(['Save', `see:Total (${note})`]);
    expect((await run('see:Total', 'Save')).did).toEqual(['see:Total', 'Save']);
    const fresh = page({ Save: button('e1') });
    fresh.runner.wait.mockResolvedValue({ tab: 't1', url: '', title: '', found: true });
    expect((await fresh.run('Save', 'see:click')).did).toEqual(['Save', 'see:click']);
    // To open a page is not to press something.
    expect((await at('shop.example.com', 'see:Total')).did).toEqual(['see:Total']);
  });

  it('shows what was asked for, once', async () => {
    const start = page({});
    const { page: all, ...rest } = await start.at('shop.example.com', 'see:total');
    expect(all).toContain('Total $7');
    expect(rest).toMatchObject({ did: ['see:total'], seen: [], problems: [] });
    // Too far down to be shown with the rest.
    const long = page({}, Array(500).fill('"Something else"'));
    const far = await long.at('shop.example.com', 'see:total');
    expect(far.page).not.toContain('Total $7');
    expect(far.seen).toEqual([expect.stringContaining('Total $7')]);
    // It was there all along, so it is not in what changed.
    expect((await page({}).run('see:total')).seen).toEqual([expect.stringContaining('Total $7')]);
    expect(await start.run('see:Thank you')).toMatchObject({
      seen: [],
      problems: [{ name: 'see:Thank you', problem: '"Thank you" did not show up.' }],
    });
    // The page can tell when there is nothing to wait for any more.
    const { wait } = start.runner;
    const nothing = { tab: 't1', url: '', title: '', found: false, isStill: true };
    wait.mockResolvedValueOnce(nothing);
    expect((await start.run('see:Thank you')).problems[0]?.problem).toBe(
      '"Thank you" did not show up, and nothing moves on this page any more.',
    );
    // But who says how long gets that long.
    expect(wait).toHaveBeenLastCalledWith('t1', 'Thank you', 0, { givesUp: false });
    wait.mockResolvedValueOnce(nothing);
    const { runner } = start;
    const ask = { tab: 't1', steps: ['see:Thank you'], files: [], max: 50_000 };
    await doSteps(runner as unknown as Runner, ask);
    expect(wait).toHaveBeenLastCalledWith('t1', 'Thank you', 5000, { givesUp: true });
  });

  it('says when a press changed nothing', async () => {
    const { run, dies } = page({ Salary: button('e1'), Name: { ref: 'e2', is: 'field' } });
    dies();
    expect(await run('Name=Ada', 'Salary')).toMatchObject({
      did: ['Name', 'Salary (nothing changed)'],
    });
  });

  it('stops at once at a check for robots', async () => {
    const { runner, at, done } = page({ Buy: button('e1') });
    const look = await runner.open();
    const notices = [`${BOT_CHECK} A person can: matcha ask help`, 'Another one'] as never[];
    runner.open.mockResolvedValueOnce({ ...look, notices });
    expect(await at('shop.example.com', 'Buy')).toMatchObject({
      ...{ did: [], problems: [{ name: 'Buy', problem: BOT_CHECK }], not_done: ['Buy'] },
      ...{
        notices: ['Another one'],
        next: expect.stringMatching(/^ask help "Show .+ --tab t\d+$/),
      },
    });
    expect(done).toEqual([]);
  });

  it('shows what it was asked to see only once', async () => {
    const long = `row: Total | ${'$7 and more '.repeat(5)}`;
    const { at } = page({}, [long]);
    const { seen, page: rest } = await at('shop.example.com', 'see:Total');
    expect(seen.join('\n')).toContain(long);
    expect(rest).not.toContain(long);
    // But nobody should think that there is nothing in that place.
    expect(rest).toContain('"Shop"\n(shown above)\n"Total $7"');
  });

  it('shows little of the rest, however short the words are that it waited for', async () => {
    const more = Array.from({ length: 300 }, (_, at) => `"Something else ${at}"`);
    const { at, runner, run, leads } = page({ Save: button('e1') }, more);
    const opened = await at('shop.example.com', 'see:Total');
    expect(opened.page?.length).toBeLessThan(1200);
    expect(opened.left_out).toBeGreaterThan(5000);
    expect(opened.seen).toEqual([expect.stringContaining('Total $7')]);
    // Who asks for more gets more. So does who sees nothing of what they wanted, or named nothing.
    const ask = { tab: 'shop.example.com', steps: ['see:Total'], files: [], max: 50_000 };
    expect((await doSteps(runner as unknown as Runner, ask)).page).toContain('else 299');
    expect((await at('shop.example.com', 'see:Thanks')).page?.length).toBeGreaterThan(5000);
    leads();
    expect((await run('Save')).page?.length).toBeGreaterThan(5000);
  });

  it('says when not all of it fits, and shows more when asked', async () => {
    const all = Array.from({ length: 300 }, (_, at) => `listitem: Total number ${at}, and more`);
    const few = await page({}, all).run('see:Total');
    expect(few.seen.join()).not.toContain('number 299');
    expect(few.notices.join()).toMatch(/There is more with "Total" than fits here: \d+ letters/);
    const { runner } = page({}, all);
    const ask = { tab: 't1', steps: ['see:Total'], files: [], seconds: 0, max: 50_000 };
    const more = await doSteps(runner as unknown as Runner, ask);
    expect(more.seen.join()).toContain('number 299');
    expect(more.notices).toEqual([]);
  });

  it('shows the new page when a step led to one', async () => {
    const { run, leads } = page({ Next: button('e1') });
    leads();
    expect(await run('Next')).toMatchObject({ page: expect.stringContaining('Shop'), now: '' });
  });

  it('finds a thing again when the page drew it anew', async () => {
    let at = 0;
    const { done, runner, run } = page({ Send: () => button(`e${++at}`) });
    const stale = new MatchaError('REF_STALE', 'Gone.');
    runner.act.mockRejectedValueOnce(stale).mockRejectedValueOnce(stale);
    expect(await run('Send')).toMatchObject({ did: ['Send'], problems: [] });
    expect(done).toEqual(['click e3']);
    runner.act.mockRejectedValue(stale);
    expect(await run('Send')).toMatchObject({ did: [], problems: [{ problem: 'Gone.' }] });
  });

  it('opens an address first, and knows one from a typing mistake', async () => {
    const { runner, at, run } = page({});
    expect(await at('shop.example.com', 'key:Tab')).toMatchObject({
      did: ['Tab'],
      page: expect.anything(),
    });
    expect(runner.open).toHaveBeenCalledWith('shop.example.com');
    await expect(at('Continue', 'key:Tab')).rejects.toMatchObject({
      code: 'BAD_INPUT',
      next: 'status',
    });
    await run('key:Tab');
    expect(runner.open).toHaveBeenCalledTimes(1);
  });
});

describe('"do" for agents', () => {
  it('writes down what was done, but never what was typed', async () => {
    const { matcha, browsers, log } = setup();
    await matcha.call(agent, 'status', {});
    const call = matcha.call(agent, 'do', { tab: 't1', steps: ['Password=hunter2222', 'Go'] });
    const done = await call;
    expect(done.did).toEqual(['Password', 'Go']);
    expect(JSON.stringify([done, log])).not.toContain('hunter2222');
    expect(log.at(-1)).toMatchObject({ call: 'do', target: 't1 Password, Go' });
    expect(browsers[0]?.act).toHaveBeenCalledTimes(2);
  });

  it('says how to use what has no name yet', () => {
    expect(() => readSteps(['Key=[hidden h3: 48 letters]'])).toThrow('h3 has no name yet');
  });

  it('puts a secret in straight from the vault, and only by itself', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(agent, 'status', {});
    const steps = (last: string) => ({ tab: 't1', steps: ['Name=ada', last] });
    await expect(matcha.call(agent, 'do', steps('Word=my [secret: shop]'))).rejects.toThrow(
      'A secret goes in a field by itself, like "Word=[secret: shop]".',
    );
    expect(browsers[0]?.act).not.toHaveBeenCalled();
    expect(await matcha.call(agent, 'do', steps('Word=[secret: shop]'))).toMatchObject({
      did: ['Name', 'Word'],
    });
    expect(browsers[0]?.fill.mock.calls).toEqual([
      ['t1', 'e1', 'shop', { code: false, quick: false }],
    ]);
  });

  it('lets other commands use names too', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(agent, 'click', { tab: 't1', ref: 'Check out' });
    const [browser] = browsers;
    expect(browser?.act.mock.calls[0]?.slice(0, 2)).toEqual(['t1', { do: 'click', ref: 'e1' }]);
    browser?.find.mockResolvedValueOnce({ close: ['Check out'] });
    const wrong = matcha.call(agent, 'click', { tab: 't1', ref: 'Checkout' });
    await expect(wrong).rejects.toMatchObject({ code: 'NOT_FOUND', next: 'look t1' });
  });

  it('chooses from any list, and from things to tick', async () => {
    const { matcha, browsers } = setup();
    await matcha.call(agent, 'status', {});
    const choose = (ref: string) => matcha.call(agent, 'choose', { tab: 't1', ref, option: 'Red' });
    await choose('e7');
    const [browser] = browsers;
    const did = () => browser?.act.mock.calls.map(([, action]: unknown[]) => action);
    // Whoever calls it a list knows that it is one, also when it looks like any other button.
    browser?.find.mockImplementation((async (_tab: string, name: string, use: string) =>
      name === 'Colour' && use === 'click' ? { ref: 'e8', is: 'button' } : { close: [] }) as never);
    await choose('Colour');
    expect(did()).toEqual([
      { do: 'choose', ref: 'e7', option: 'Red' },
      { do: 'choose', ref: 'e8', option: 'Red' },
    ]);
    browser?.find.mockResolvedValue({ ref: 'e9', is: 'off' });
    await choose('Colour');
    expect(did()?.at(-1)).toEqual({ do: 'click', ref: 'e9' });
    // It is so already.
    browser?.find.mockResolvedValue({ ref: 'e9', is: 'on' });
    expect(await choose('Colour')).toMatchObject({ now: '', gone: [] });
    expect(browser?.act).toHaveBeenCalledTimes(3);
  });
});
