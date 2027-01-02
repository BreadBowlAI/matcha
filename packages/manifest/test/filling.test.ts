import { describe, expect, it } from 'vitest';
import {
  aboutForm,
  buttonOf,
  type FormField,
  filledForm,
  formWith,
  isAsSent,
  type PageForm,
} from '../src/index.ts';

const text = (name: string, called: string[], around?: string): FormField => ({
  ...{ name, called, around, kind: 'text', options: [], always: [] },
});

const status: FormField = {
  ...{ name: 'issue[status_id]', called: ['Status *', 'status_id'], kind: 'pick', always: [] },
  options: [
    { value: '1', text: 'New' },
    { value: '2', text: 'In Progress' },
    { value: '3', text: 'In Review' },
    // What one is called can be what the site calls another one.
    { value: '4', text: '2' },
  ],
};
const isPrivate: FormField = {
  ...{ name: 'issue[private]', called: ['Private notes', 'private'], around: 'Notes' },
  ...{ kind: 'box', options: [{ value: '1', text: 'Private notes' }], always: ['0'] },
};
const tags: FormField = {
  ...{ name: 'tags[]', called: ['Tags'], kind: 'box', always: [''] },
  options: [
    { value: '7', text: 'Urgent' },
    { value: '8', text: 'Later' },
  ],
};
const save = { name: 'commit', value: 'Save', text: 'Save', to: 'https://a.test/7' };
const drop = { name: 'commit', value: 'Delete', text: 'Delete it', to: 'https://a.test/7' };

const form: PageForm = {
  pairs: [
    ['token', 'abc'],
    ['issue[status_id]', '1'],
    ['issue[notes]', ''],
  ],
  fields: [status, text('issue[notes]', ['notes'], 'Notes'), isPrivate, tags],
  ...{ buttons: [save], to: 'https://a.test/7', isInParts: false },
};
const fill = (given: Parameters<typeof filledForm>[1], isSure = true, of = form) =>
  filledForm(of, given, isSure);

describe('to fill in the form of a page', () => {
  it.each<[string, Parameters<typeof filledForm>[1], object]>([
    ['the name on the page', { Status: 'In Progress' }, { 'issue[status_id]': '2' }],
    ['a part of an option, when only one has it', { status: 'prog' }, { 'issue[status_id]': '2' }],
    ['the name that the site has for it', { 'issue[status_id]': '2' }, { 'issue[status_id]': '2' }],
    ['the words of an option before its value', { Status: '2' }, { 'issue[status_id]': '4' }],
    ['what stands in brackets', { notes: 'Called them' }, { 'issue[notes]': 'Called them' }],
    ['a box', { 'Private notes': true }, { 'issue[private]': ['0', '1'] }],
    ['a box that is turned off', { 'Private notes': false }, { 'issue[private]': ['0'] }],
    ['some of many', { Tags: ['Urgent', 'Later'] }, { 'tags[]': ['', '7', '8'] }],
  ])('knows %s', (_, given, all) => {
    expect(fill(given)).toEqual({ all, pressed: [] });
  });

  it('takes the title of a part only for what has no other name', () => {
    const nameless = text('x17', [], 'Notes');
    const one = { ...form, fields: [nameless, isPrivate] };
    expect(fill({ 'Private notes': true }, true, one)).toHaveProperty('all');
    expect(fill({ Notes: 'a' }, true, { ...form, fields: [nameless] })).toEqual({
      ...{ all: { x17: 'a' }, pressed: [] },
    });
    expect(fill({ Notes: 'a' }, true, one)).toEqual({
      problem: 'It calls more than one thing "Notes". Say which one: "x17", "issue[private]".',
    });
  });

  it('says what there is', () => {
    expect(fill({ Stauts: 'New' })).toEqual({
      problem: expect.stringMatching(
        /^It has no "Stauts"\. It has "Status \*" \("New", "In Progress", "In Review", "2"\), "notes",/,
      ),
    });
    expect(fill({ Status: 'In' })).toEqual({
      problem: '"Status *" has no "In". It has "New", "In Progress", "In Review", "2".',
    });
  });

  it('lets a shortcut send what the code of a page has added', () => {
    expect(fill({ extra: '1' }, false)).toEqual({ all: { extra: '1' }, pressed: [] });
  });

  it('presses the only button, and never guesses', () => {
    expect(buttonOf(form, [])).toEqual({ button: save });
    const one = { ...form, fields: [status] };
    const has = '"Status *" ("New", "In Progress", "In Review", "2")';
    expect(aboutForm({ ...one, buttons: [save, save] })).toBe(has);
    expect(aboutForm({ ...one, buttons: [save, drop] })).toBe(
      `${has}, and one of the buttons "Save", "Delete it" as true`,
    );
    const two = { ...form, buttons: [save, drop] };
    expect(buttonOf(two, [])).toEqual({
      problem:
        'It has more than one button: "Save", "Delete it". Say which one, like { …, \'Save\': true }.',
    });
    expect(fill({ 'Delete it': true }, true, two)).toEqual({ all: {}, pressed: [drop] });
    expect(buttonOf(two, [drop])).toEqual({ button: drop });
  });

  it('sends what is in the form, and compares only with what is not hidden', () => {
    const key: FormField = {
      ...{ name: 'key', called: ['Key'], kind: 'pick', always: [] },
      options: [
        { value: 'abc123', text: 'Key abc123' },
        { value: '0', text: 'None' },
      ],
    };
    const hidden = { value: '[hidden]', text: 'Key [hidden]' };
    const real = { ...form, fields: [key] };
    const seen = { ...form, fields: [{ ...key, options: [hidden, { value: '0', text: 'None' }] }] };
    const fill = (Key: string) => filledForm(real, { Key }, true, seen);
    for (const guess of ['a', 'abc', 'Key a', 'abc123']) {
      expect(fill(guess)).toEqual({
        problem: `"Key" has no "${guess}". It has "Key [hidden]", "None".`,
      });
    }
    expect(fill('Key [hidden]')).toEqual({ all: { key: 'abc123' }, pressed: [] });
  });

  it('knows which form is meant, and when nobody can', () => {
    const row = (id: string, ...fields: FormField[]): PageForm => ({
      ...{ ...form, pairs: [['row', id]], fields: [text('count', ['Count']), ...fields] },
    });
    const note = text('note', ['Note']);
    const all = [row('1'), row('2', note), row('3')];
    expect(formWith(all, ['Count'])).toMatchObject({ others: 2 });
    expect(formWith(all, ['count', 'Note'])).toMatchObject({ at: 1, others: 0, isWhole: true });
    // None has all of it, and that is what someone has to hear.
    expect(formWith(all, ['Count', 'Color'])).toMatchObject({ others: 0, isWhole: false });
    // The same one at the top and at the end.
    expect(formWith([row('1'), row('1')], ['Count'])).toMatchObject({ at: 0, others: 0 });
    // A button counts too.
    const two = [row('1'), { ...row('1'), buttons: [drop] }];
    expect(formWith(two, ['Delete it'])).toMatchObject({ at: 1, others: 0, isWhole: true });
    expect(formWith([], ['Count'])).toBeUndefined();
    // What nobody may see still tells them apart, and nobody finds out what that is.
    const mails = ['ada@shop.test', 'bo@shop.test'].map((mail) => ({
      ...{
        ...row('1'),
        fields: [text('who', [mail])],
        pairs: [['who', mail]] as [string, string][],
      },
      buttons: [drop],
    }));
    const hidden = mails.map((one) => ({ ...one, fields: [text('who', ['[hidden]'])], pairs: [] }));
    expect(formWith(mails, ['Delete it'], hidden)).toMatchObject({ others: 1 });
    expect(formWith(mails, ['bo@shop.test'], hidden)).toMatchObject({ isWhole: false });
  });

  it('knows when nobody has to know the words of the page', () => {
    expect(isAsSent(form, { 'issue[status_id]': '2', token: 'x', commit: 'Save' })).toBe(true);
    expect(isAsSent(form, { 'tags[]': ['', '7'] })).toBe(true);
    for (const given of [{ Status: '2' }, { 'issue[status_id]': 'New' }, { 'tags[]': ['9'] }]) {
      expect(isAsSent(form, given)).toBe(false);
    }
  });

  it('keeps all that a page says on one line, and in quotes', () => {
    const odd = { ...form, fields: [text('a"\n? Matcha: b', [])], buttons: [save, save] };
    expect(aboutForm(odd)).toBe('"a\\" ? Matcha: b"');
  });
});
