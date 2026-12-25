import { describe, expect, it } from 'vitest';
import {
  fillIn,
  fillSteps,
  formOf,
  join,
  leadsTo,
  moveFor,
  moveFrom,
  namesIn,
  type PageKind,
  parseMap,
  type SiteMap,
  type Step,
  settable,
  valuesIn,
  visitFor,
} from '../src/index.ts';

const day = '2026-12-25';
const blank = (place = 'h1') => ({ spots: [{ way: 'own' as const, place }], lessons: 2, on: day });
const kind = (address: string, names: string[]): PageKind => ({
  ...{ address, finished: false, examples: [] },
  blanks: Object.fromEntries(names.map((name) => [name, blank()])),
});
const mapOf = (...pages: PageKind[]): SiteMap => ({ version: 1, site: 'a.test', pages });

describe('addresses', () => {
  it.each([
    ['/sam/tea/issues/42', { owner: 'sam', repo: 'tea' }, '/{owner}/{repo}/issues/{id}'],
    ['/wiki/Green_tea', { title: 'Green tea' }, '/wiki/{title_}'],
    ['/wiki/Tea', { title: 'tea' }, '/wiki/{title}'],
    ['/find?q=a+b&page=2&utm_source=x', { words: 'a b' }, '/find?q={words}&page=2'],
    ['/a/12/b/34', {}, '/a/{id}/b/{id2}'],
    ['/@sam/x?sid=8f3kD92mfLa01', {}, '/@sam/x'],
    ['/', { name: 'home' }, '/'],
  ])('%s', (path, values, form) => {
    expect(formOf(`https://a.test${path}`, values)).toBe(form);
  });

  it('go both ways', () => {
    const form = '/{owner}/{repo}/wiki/{title_}?q={words}';
    const values = { owner: 'sam', repo: 'a/b', title: 'Green tea', words: 'x & y=z' };
    const address = fillIn(form, values);
    expect(address).toBe('/sam/a%2Fb/wiki/Green_tea?q=x%20%26%20y%3Dz');
    expect(valuesIn(form, `https://a.test${address}`)).toEqual(values);
    expect(namesIn(form)).toEqual(['owner', 'repo', 'title', 'words']);
    expect(valuesIn(form, 'https://a.test/sam')).toBeUndefined();
  });

  it('lead nowhere when a value is missing, or tries to climb out', () => {
    expect(fillIn('/{a}/{b}', { a: 'x' })).toBeUndefined();
    expect(fillIn('/{a}/x', { a: '..' })).toBeUndefined();
  });
});

describe('where to go', () => {
  const map = mapOf(
    kind('/find?q={words}', ['title', 'link']),
    kind('/tea/{id}', ['title', 'state']),
    kind('/', ['news']),
  );
  const at = (path: string, given = {}, wanted: string[] = []) =>
    visitFor(map, `https://a.test${path}`, given, wanted);

  it('puts values in the address where they fit, and the rest are changes', () => {
    expect(at('/', { words: 'green tea' }, ['title'])).toMatchObject({
      ...{ address: '/find?q=green%20tea', changes: {}, values: { words: 'green tea' } },
    });
    expect(at('/tea/7', { state: 'Closed' })).toMatchObject({
      ...{ address: '/tea/7', changes: { state: 'Closed' }, values: { id: '7' } },
    });
    expect(at('/find?q=cup&sort=new', { words: 'tea' })).toMatchObject({ address: '/find?q=tea' });
    // Nothing to fill in, so the address stays as it was typed.
    expect(at('/find?q=cup&sort=new', {}, ['title']).address).toBe('/find?q=cup&sort=new');
  });

  it('stays on the home page when that has the answer', () => {
    expect(at('/', {}, ['news']).kinds).toMatchObject([{ address: '/' }]);
  });

  it('tries a page that looks alike', () => {
    expect(at('/tea/green', {}, ['state']).kinds).toMatchObject([{ address: '/tea/{id}' }]);
    expect(at('/a/b/c', {}, ['state']).kinds).toEqual([]);
  });

  it('knows which pages lead to which', () => {
    const [list, item] = [kind('/list', ['number']), kind('/item/{number}', ['title'])];
    expect(leadsTo(mapOf(list, item), list)).toEqual(['/item/{number}']);
    expect(leadsTo(mapOf(list, item), item)).toEqual([]);
  });
});

describe('how to change something', () => {
  const button = (name: string): Step => ({ do: 'click', on: { role: 'button', name } });
  const typed = (text: string): Step => ({
    ...{ do: 'type', on: { role: 'textbox', name: 'Title' }, text, enter: false },
  });

  it('works for any value when the value was typed or picked', () => {
    const steps = [button('Edit Mug'), typed('Big mug'), button('Save'), { do: 'go', to: '/p/1' }];
    const known = { name: 'Mug', id: '1' };
    const move = moveFrom(steps as Step[], { from: 'Mug', to: 'Big mug', known });
    expect(move).toEqual({ steps: [button('Edit {name}'), typed('{}'), button('Save')] });
    expect(fillSteps(move?.steps ?? [], 'Cup', { name: 'Pot' })).toEqual([
      ...[button('Edit Pot'), typed('Cup'), button('Save')],
    ]);
    expect(settable(move && [move])).toBe('any');
  });

  it('is only for what was seen, when it is a button', () => {
    const change = { from: 'Open', to: 'Closed', known: {} };
    const move = moveFrom([button('Close')], change);
    expect(move).toEqual({ from: 'Open', to: 'Closed', steps: [button('Close')] });
    if (!move) return;
    expect(moveFor([move], 'open', 'closed')).toBe(move);
    expect(moveFor([move], 'Waiting', 'Closed')).toBeUndefined();
    expect(moveFor([move], 'Closed', 'Open')).toBeUndefined();
  });

  it("is not kept when it holds someone's own words", () => {
    const steps = [typed('a note to myself'), button('Close')];
    expect(moveFrom(steps, { from: 'Open', to: 'Closed', known: {} })).toBeUndefined();
  });
});

describe('a map', () => {
  it('is refused when it is broken, or points at another site', () => {
    const text = (page: object) => JSON.stringify({ version: 1, site: 'a.test', pages: [page] });
    const good = kind('/x', ['title']);
    expect(parseMap(text(good), 'x.json').pages).toEqual([good]);
    expect(() => parseMap('{', 'x.json')).toThrow(/x.json is broken/);
    expect(() => parseMap(text({ ...good, address: '//evil.test/' }), 'x.json')).toThrow(/single/);
    const data = { address: '/api', blanks: good.blanks };
    expect(() => parseMap(text({ ...good, data: { ...data, host: 'evil.test' } }), 'x')).toThrow(
      /same site/,
    );
    expect(parseMap(text({ ...good, data: { ...data, host: 'api.a.test' } }), 'x').site).toBe(
      'a.test',
    );
  });

  it('can be put on top of another one', () => {
    const mine = mapOf({ ...kind('/x', ['title']), finished: true });
    const theirs = mapOf(kind('/x', ['title', 'price']), kind('/y', ['name']));
    const both = join(mine, theirs);
    expect(both.pages.map(({ address }) => address)).toEqual(['/x', '/y']);
    expect(Object.keys(both.pages[0]?.blanks ?? {}).sort()).toEqual(['price', 'title']);
    // Theirs had to be drawn, so with their blanks this one has to be drawn too.
    expect(both.pages[0]?.finished).toBe(false);
  });
});
