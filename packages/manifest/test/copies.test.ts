import { describe, expect, it } from 'vitest';
import { copiedIn, type Field } from '../src/copies.ts';
import { type Method, type Sending, type Sent, sentFrom } from '../src/sending.ts';

const json = (data: unknown) => sentFrom(JSON.stringify(data), 'application/json') as Sent;
const form = (all: Record<string, string>): Sent => ({ written: 'form', of: { all } });
const send = (to: string, body: Sent): Sending => {
  const [method, address = ''] = to.split(' ');
  return { do: 'send', method: method as Method, address, headers: {}, fields: {}, body };
};
/** What the site had said of tea 7 when someone opened it. */
const tea = {
  id: 7,
  title: 'Sencha',
  done: false,
  price: 9,
  note: '',
  tags: ['green'],
  shop: null,
};
const before = [{ teas: [{ ...tea, id: 8, title: 'Hojicha' }, tea] }];
const values = { id: '7' };

describe('what belongs to one thing only', () => {
  it('sees when all of a thing is sent for one change', () => {
    const all = send('POST /api/teas/{id}', json({ ...tea, id: '{id}', done: true }));
    expect(copiedIn(all, { values, before })).toEqual({
      names: ['title', 'price', 'note', 'tags', 'shop'],
    });
    const inside = send('PUT /api/save', json({ tea: { id: '{id}', done: true, price: 9 } }));
    expect(copiedIn(inside, { values, before })).toEqual({ names: ['price'] });
  });

  it('lets through what is only the change', () => {
    const none = (to: string, data: unknown) =>
      expect(copiedIn(send(to, json(data)), { values, before })).toBeUndefined();
    none('POST /api/teas/{id}', { done: true });
    none('POST /api/teas/{id}', { id: '{id}', title: '{title}' });
    // Something new that belongs to it. That both have an empty note says nothing.
    none('POST /api/teas/{id}/comments', { text: '{text}', note: '', kind: 'comment' });
    none('POST /api/teas', { title: '{title}', price: 9 });
  });

  it('goes by what the site said last', () => {
    const undo = send('POST /api/teas/{id}', json({ done: false }));
    const now = [{ ...tea, done: true }, ...before];
    expect(copiedIn(undo, { values, before: now })).toBeUndefined();
    expect(copiedIn(undo, { values, before })).toEqual({ names: ['done'] });
  });

  it('takes nothing for nothing, whichever way it is written', () => {
    const all = send('PUT /api/teas/{id}', json({ id: '{id}', title: '{title}', shop: [] }));
    expect(copiedIn(all, { values, before })).toEqual({ names: ['shop'] });
    // The one that goes with it was not there before, so it can be a part of what was done.
    const close = send('PUT /api/teas/{id}', json({ id: '{id}', done: true, why: '' }));
    expect(copiedIn(close, { values, before })).toBeUndefined();
  });

  it('sees its number under another name', () => {
    const say = send('POST /t/{slug}/say', json({ tea_id: 7431, text: '{text}' }));
    const here = { values: { slug: 'sencha', text: 'Hi' }, before: [{ slug: 'sencha', id: 7431 }] };
    expect(copiedIn(say, here)).toEqual({ names: ['tea_id'] });
  });

  it('sees it also when a value is a word in it', () => {
    const named = send('POST /api/teas/{tea}', json({ name: '{tea} of summer', done: true }));
    const here = {
      values: { tea: 'sencha' },
      before: [{ id: 'sencha', name: 'Sencha of summer' }],
    };
    expect(copiedIn(named, here)).toEqual({ names: ['name'] });
    const other = { ...here, before: [{ id: 'sencha', name: 'Sencha of spring' }] };
    expect(copiedIn(named, other)).toBeUndefined();
  });

  it('leaves the rest out where a site takes only what changes', () => {
    const part = send('PATCH /api/teas/{id}', json({ done: true, title: 'Sencha', price: 9 }));
    expect(copiedIn(part, { values, before })).toMatchObject({
      ...{ names: ['title', 'price'], without: { method: 'PATCH', body: { all: { done: true } } } },
    });
    const op = (path: string, value: unknown) => ({ op: 'add', path, value });
    const list = [op('/title', '{title}'), op('/price', 9), op('/tags', ['green'])];
    const steps = send('PATCH /api/teas/{id}', json(list));
    expect(copiedIn(steps, { values, before })?.without?.body).toEqual(
      json([op('/title', '{title}')]),
    );
    // A site can say that there is nothing in one way, or not at all, and its page in another.
    const { tags: _, ...bare } = tea;
    const empty = [op('/title', '{title}'), op('/shop', []), op('/tags', [])];
    const without = copiedIn(send('PATCH /api/teas/{id}', json(empty)), { values, before: [bare] });
    expect(without?.without?.body).toEqual(json([op('/title', '{title}')]));
    // It was like that before. So nobody can tell what the change is.
    const same = send('PATCH /api/teas/{id}', json({ id: '{id}', price: 9 }));
    expect(copiedIn(same, { values, before })?.without).toBeUndefined();
  });
});

describe('the other fields of a form', () => {
  const field = (name: string, value = '', isHidden = false): Field => ({ name, value, isHidden });
  const from = 'https://shop.example/ada/tea/settings';
  const given = { repo: 'tea', about: 'All of it' };
  const settings = [field('name', 'tea'), field('about', 'All of it'), field('website')];
  const save = (more: Record<string, string>) =>
    send('POST /ada/{repo}/settings', form({ name: '{repo}', about: '{about}', ...more }));

  it('sees what the page of one thing has filled in', () => {
    const here = { values: given, before: [], from, form: settings };
    expect(copiedIn(save({ website: '', action: 'update' }), here)).toEqual({ names: ['website'] });
    // A box that is not ticked is not sent at all, and others have it ticked.
    const boxes = { ...here, form: [...settings.slice(0, 2), field('private')] };
    expect(copiedIn(save({ action: 'update' }), boxes)).toEqual({ names: ['private'] });
    const nothingElse = { ...here, form: settings.slice(0, 2) };
    expect(copiedIn(save({ action: 'update' }), nothingElse)).toBeUndefined();
  });

  it('lets through a form for something new', () => {
    const say = send('POST /ada/{repo}/say', form({ text: '', status: 'close', ref: 'main' }));
    const empty = [field('text'), field('ref', 'main', true)];
    expect(copiedIn(say, { values: given, before: [], from, form: empty })).toBeUndefined();
    // The same page for all of them, so it says the same for all of them.
    const add = send('POST /add', form({ name: '{repo}', kind: 'Default' }));
    const page = 'https://shop.example/add';
    const same = { values: given, before: [], from: page, form: [field('kind', 'Default')] };
    expect(copiedIn(add, same)).toBeUndefined();
  });

  it('does not take a count of 0 for something that anyone filled in', () => {
    const label = send('POST /ada/{repo}/labels', form({ name: '{about}', order: '0', color: '' }));
    const empty = [field('name'), field('exclusive'), field('order', '0'), field('color')];
    const here = { values: given, before: [], from, form: empty };
    expect(copiedIn(label, here)).toBeUndefined();
    const filled = { ...here, form: [...empty, field('website', 'https://ada.example')] };
    expect(copiedIn(label, filled)?.names).toContain('order');
  });

  it('has nothing of this one when all the rest is from its page', () => {
    const { body, ...step } = save({});
    const rest = { page: '/ada/{repo}/settings' };
    const whole = { ...step, body: { ...(body as object), rest } as Sent };
    const here = { values: given, before: [], from, form: settings };
    expect(copiedIn(save({}), here)).toEqual({ names: ['website'] });
    expect(copiedIn(whole, here)).toBeUndefined();
  });

  it('sees a hidden id of that one', () => {
    const say = send('POST /ada/{repo}/say', form({ text: '{about}', repo_id: '7431', yes: '1' }));
    const hidden = [field('text'), field('repo_id', '7431', true), field('yes', '1', true)];
    expect(copiedIn(say, { values: given, before: [], from, form: hidden })).toEqual({
      names: ['repo_id'],
    });
  });
});
