import { describe, expect, it } from 'vitest';
import { findNamed, noTab, pickFrom } from '../src/names.ts';

const card = (name: string, price: string, at: number) => `
      - generic [ref=e${at}]:
        - link "${name}" [ref=e${at + 1}] [cursor=pointer]:
          - /url: /items/${at}
          - img "${name}"
        - link "${name}" [ref=e${at + 2}] [cursor=pointer]:
          - /url: /items/${at}
        - generic [ref=e${at + 3}]:
          - generic [ref=e${at + 4}]: ${price}
          - button "Add to cart" [ref=e${at + 5}] [cursor=pointer]`;
const shop = `
- generic [ref=e1]:
  - banner [ref=e2]:
    - heading "Log in" [level=1] [ref=e3]
    - button "Log in" [ref=e4]
    - button "Cart, 2 items" [ref=e5]
    - button [ref=e6] [cursor=pointer]: All Items
    - generic [aria-hidden] [ref=e7]:
      - button "Log out" [ref=e8]
  - main [ref=e9]:
    - list [ref=e10]:${card('Tea pot', '$7', 20)}${card('Tea tin', '$10', 30)}`;
const form = `
- generic [ref=e1]:
  - textbox "First Name *" [ref=e2]
  - generic [ref=e3]: Your town
  - textbox [ref=e4]
  - generic [ref=e5]: Milk
  - checkbox [ref=e6]
  - checkbox "I agree" [ref=e7]
  - button "Continue" [disabled] [ref=e8]
  - button "Delete account" [ref=e9]
  - button "Delete all" [ref=e10]`;

describe('a tab that is not there', () => {
  it('may be an address, and then that has to be opened first', () => {
    expect(noTab('t9')).toMatchObject({ code: 'NOT_FOUND', next: 'status' });
    expect(noTab('shop.com/tea')).toMatchObject({ code: 'BAD_INPUT', next: 'open shop.com/tea' });
  });
});

describe('finding things by name', () => {
  it.each([
    ['Log in', 'e4'],
    ['log_in', 'e4'],
    ['Cart', 'e5'],
    ['all items', 'e6'],
    ['Tea pot > Add to cart', 'e25'],
    ['$10 > Add to cart', 'e35'],
    ['Tea tin', 'e31'],
    ['e30', 'e30'],
  ])('knows what is meant by %s', (name, ref) => {
    expect(findNamed(shop, name, 'click')).toEqual({ ref });
  });

  it.each([
    ['first_name', 'e2'],
    ['Your town', 'e4'],
    ['I agree', 'e7'],
  ])('finds the field %s', (name, ref) => {
    expect(findNamed(form, name, 'set')).toEqual({ ref });
  });

  it('knows the choices of a group that lacks the one that is wanted', () => {
    const size = `- group "Size" [ref=e1]:
  - radio "Small" [ref=e2]
  - radio "Large" [ref=e3]
- radio "Gift" [ref=e4]
`;
    expect(findNamed(size, 'Size > Small', 'set')).toEqual({ ref: 'e2' });
    expect(findNamed(size, 'Size', 'set')).toMatchObject({ choices: ['Small', 'Large'] });
    expect(findNamed(size, 'Sizes', 'set')).not.toHaveProperty('choices');
  });

  it('says how to tell several apart', () => {
    expect(findNamed(shop, 'Add to cart', 'click')).toMatchObject({
      many: ['Tea pot > Add to cart', 'Tea tin > Add to cart'],
    });
  });

  it('leaves out what can not be meant', () => {
    const found = findNamed(shop, 'Add to cart', 'click');
    expect(found).toMatchObject({ refs: ['e25', 'e35'] });
    expect(findNamed(shop, 'Add to cart', 'click', { not: ['e25'] })).toEqual({ ref: 'e35' });
    expect(findNamed(shop, 'Add to cart', 'click', { inside: 'e20' })).toEqual({ ref: 'e25' });
  });

  it('never presses something that is only called almost that', () => {
    expect(findNamed(form, 'Delete', 'click')).toEqual({ close: ['Delete account', 'Delete all'] });
    expect(findNamed(shop, 'Tea', 'click')).toEqual({ close: ['Tea pot', 'Tea tin'] });
    expect(findNamed(shop, 'Coffee > Add to cart', 'click')).toEqual({
      close: ['Add to cart', 'Cart, 2 items'],
    });
  });

  it('does not give the words between two boxes to the wrong one', () => {
    expect(findNamed(form, 'Milk', 'set')).toEqual({ close: [] });
  });

  it('knows a field by the words next to it, or by how its name starts', () => {
    const order = `
- generic [ref=e1]:
  - heading "Address" [level=2] [ref=e2]
  - textbox "Street" [ref=e3]
  - generic [ref=e4]: Full name
  - textbox "e.g. Ada Lovelace" [ref=e5]
  - textbox "Town must be between 3 and 128 characters!" [ref=e6]
  - textbox "Check-in required" [ref=e7]
  - checkbox "Early check-in" [ref=e8]
  - textbox "Phone (home)" [ref=e9]
  - textbox "Phone at work" [ref=e10]`;
    const find = (name: string) => findNamed(order, name, 'set');
    expect(find('Full name')).toEqual({ ref: 'e5', as: 'e.g. Ada Lovelace' });
    expect(find('Town')).toEqual({ ref: 'e6', as: 'Town must be between 3 and 128 characters!' });
    expect(find('Check-in')).toEqual({ ref: 'e7' });
    expect(find('Phone')).toEqual({ ref: 'e9' });
    // A heading is about more than the first field under it.
    expect(find('Address')).toEqual({ close: [] });
    expect(find('Tow')).toMatchObject({ close: ['Town must be between 3 and 128 characters!'] });
  });

  it('calls a field in a table what its column is called', () => {
    const table = `
- grid [ref=e1]:
  - rowgroup:
    - row [ref=e2]:
      - 'columnheader "Language: activate to sort" [ref=e3] [cursor=pointer]': Language
      - columnheader "Brand Acme" [ref=e4]:
        - generic [ref=e5]: Brand
        - searchbox [ref=e6]: Acme
      - columnheader "Qty" [ref=e7]
      - columnheader "Kind" [ref=e28]:
        - button "Kind" [ref=e32]
    - row [ref=e8]:
      - columnheader [ref=e9]:
        - textbox "Search" [ref=e10]
      - columnheader [ref=e11]
      - columnheader [ref=e13]
      - columnheader "--any--" [ref=e29]:
        - combobox [ref=e12]:
          - option "--any--" [selected]
  - rowgroup:
    - row [ref=e14]:
      - cell "Tea pot" [ref=e15]
      - cell "Acme" [ref=e16]
      - cell [ref=e17]:
        - textbox [ref=e18]
      - cell "Black" [ref=e30]
    - row [ref=e19]:
      - cell "Tea tin" [ref=e20]
      - cell "Acme" [ref=e21]
      - cell [ref=e22]:
        - textbox [ref=e23]
      - cell "Green" [ref=e31]
    - row [ref=e24]:
      - cell "Total" [ref=e25]
      - cell [ref=e26]:
        - textbox [ref=e27]`;
    const find = (name: string, use: 'click' | 'set' = 'set') => findNamed(table, name, use);
    expect(find('Language')).toEqual({ ref: 'e10' });
    expect(find('Tea tin > Qty')).toEqual({ ref: 'e23' });
    expect(find('Qty')).toMatchObject({ many: ['Tea pot > Qty', 'Tea tin > Qty'] });
    expect(find('Brand')).toEqual({ ref: 'e6' });
    expect(find('Kind')).toEqual({ ref: 'e12' });
    // A press goes to the words of the head, and not to the box in it.
    expect(find('Brand', 'click')).toEqual({ ref: 'e5' });
    expect(find('Language', 'click')).toEqual({ ref: 'e3' });
    expect(find('Kind', 'click')).toEqual({ ref: 'e32' });
  });

  it('presses the button in the head of a table, and not the plain words at its foot', () => {
    const table = `
- table [ref=e1]:
  - row [ref=e2]:
    - columnheader "Salary: press to sort" [ref=e3]:
      - button "Salary: press to sort" [ref=e4]
  - row [ref=e5]:
    - columnheader "Salary" [ref=e6]`;
    expect(findNamed(table, 'Salary', 'click')).toMatchObject({ ref: 'e4' });
  });

  it('knows a card by its title, and a field by what it shows while it is empty', () => {
    const page = `
- link [ref=e1] [cursor=pointer]:
  - /url: /tea
  - heading "Tea pot" [level=3] [ref=e2]
  - generic [ref=e3]: Green, $7
- textbox "Address must have 3 letters" [ref=e4]:
  - /placeholder: Address
- generic [ref=e5]: Sort me`;
    expect(findNamed(page, 'Tea pot', 'click')).toEqual({ ref: 'e1', as: 'Tea pot Green, $7' });
    expect(findNamed(page, 'Tea', 'click')).toEqual({ close: ['Tea pot Green, $7'] });
    expect(findNamed(page, 'Address', 'set')).toMatchObject({ ref: 'e4' });
    // It may still do something. That is for the agent to say.
    expect(findNamed(page, 'Sort me', 'click')).toEqual({ close: [], words: 'e5' });
  });

  it('does not take what is typed in a field for its name', () => {
    const search = `
- generic [ref=e1]:
  - textbox [ref=e2]: Tea pot
  - listbox "Subjects" [ref=e3]
  - link "Tea pot" [ref=e4] [cursor=pointer]:
    - /url: /items/1`;
    expect(findNamed(search, 'Tea pot', 'click')).toEqual({ ref: 'e4' });
    expect(findNamed(search, 'Subject', 'set')).toEqual({ ref: 'e3', as: 'Subjects' });
    expect(findNamed(search, 'Sub', 'set')).toEqual({ close: ['Subjects'] });
  });

  it('picks the option that someone means, if there is just one', () => {
    const sizes = ['8 oz $30.00 (539 left)', '33.8 oz $49.00 (553 left)', '3 oz', 'Extra large'];
    expect(pickFrom(sizes, '33.8 oz')).toBe(sizes[1]);
    expect(pickFrom(sizes, '3 OZ')).toBe('3 oz');
    expect(pickFrom(sizes, 'large')).toBe('Extra large');
    expect(pickFrom(sizes, 'oz')).toBeUndefined();
    expect(pickFrom(sizes, '8')).toBe(sizes[0]);
    expect(pickFrom(sizes, 'Small')).toBeUndefined();
  });

  it('finds a choice in a list that is open, and says what else is in there', () => {
    const page = `
- link "Large" [ref=e1] [cursor=pointer]
- button "Size" [ref=e2]
- listbox [ref=e3]:
  - option "Small" [ref=e4]:
    - button "Info" [ref=e5]
  - option "Large (3 left)" [ref=e6]
  - option "Extra large" [ref=e7]
  - option "Extra huge" [disabled] [ref=e8]
- list [ref=e9]:
  - listitem [ref=e10] [cursor=pointer]:
    - button "Round" [ref=e11]
  - listitem [ref=e12] [cursor=pointer]: Square`;
    const pick = (name: string, scope = { not: ['e1', 'e2'] }) =>
      findNamed(page, name, 'pick', scope);
    expect(pick('small')).toEqual({ ref: 'e4' });
    expect(pick('large')).toEqual({ ref: 'e6', as: 'Large (3 left)' });
    expect(pick('huge')).toEqual({ off: true });
    expect(pick('Round')).toEqual({ ref: 'e11' });
    expect(pick('Square')).toEqual({ ref: 'e12' });
    // It could be two of them, or none. Then these are the ones there are.
    const sizes = ['Small', 'Info', 'Large (3 left)', 'Extra large', 'Extra huge'];
    const all = [...sizes, 'Round', 'Square'];
    expect(pick('extra')).toEqual({ close: all });
    expect(pick('Tiny')).toEqual({ close: all });
    expect(findNamed(page, 'Tiny', 'pick', { inside: 'e3' })).toEqual({ close: sizes });
    expect(findNamed(page, 'Large', 'pick')).toEqual({ ref: 'e1' });
  });

  it('knows what can not be used right now', () => {
    expect(findNamed(form, 'Continue', 'click')).toEqual({ off: true });
    expect(findNamed(shop, 'Log out', 'click')).toEqual({ off: true });
  });

  it('says which ones there are by ref when they all look the same', () => {
    const item = (at: number, name: string) => `
    - listitem [ref=e${at}]:
      - checkbox "Done" [ref=e${at + 1}]
      - text: ${name}`;
    const list = (...names: string[]) =>
      `- list [ref=e1]:${names.map((name, at) => item(10 * (at + 1), name)).join('')}`;
    expect(findNamed(list('milk', 'milk'), 'milk > Done', 'set')).toMatchObject({
      many: ['e11', 'e21'],
    });
    expect(findNamed(list('milk', 'tea', 'milk'), 'Done', 'set')).toMatchObject({
      many: ['e11', 'tea > Done', 'e31'],
    });
  });

  it('does not choose when the words are as close to one as to the other', () => {
    const flat = `
- generic [ref=e1]:
  - button "Delete" [ref=e2]
  - generic [ref=e3]: First
  - button "Delete" [ref=e4]
  - generic [ref=e5]: Second`;
    expect(findNamed(flat, 'First > Delete', 'click')).toMatchObject({ many: ['e2', 'e4'] });
  });
});
