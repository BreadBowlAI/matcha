import { describe, expect, it } from 'vitest';
import { findNamed } from '../src/names.ts';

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

  it('says how to tell several apart', () => {
    expect(findNamed(shop, 'Add to cart', 'click')).toEqual({
      many: ['Tea pot > Add to cart', 'Tea tin > Add to cart'],
    });
  });

  it('never presses something that is only called almost that', () => {
    expect(findNamed(form, 'Delete', 'click')).toEqual({ close: ['Delete account', 'Delete all'] });
    expect(findNamed(shop, 'Tea', 'click')).toEqual({ close: ['Tea pot', 'Tea tin'] });
    expect(findNamed(shop, 'Coffee > Add to cart', 'click')).toEqual({ close: ['Add to cart'] });
  });

  it('does not give the words between two boxes to the wrong one', () => {
    expect(findNamed(form, 'Milk', 'set')).toEqual({ close: [] });
  });

  it('knows what can not be used right now', () => {
    expect(findNamed(form, 'Continue', 'click')).toEqual({ off: true });
    expect(findNamed(shop, 'Log out', 'click')).toEqual({ off: true });
  });

  it('does not choose when the words are as close to one as to the other', () => {
    const flat = `
- generic [ref=e1]:
  - button "Delete" [ref=e2]
  - generic [ref=e3]: First
  - button "Delete" [ref=e4]
  - generic [ref=e5]: Second`;
    expect(findNamed(flat, 'First > Delete', 'click')).toEqual({ many: ['e2', 'e4'] });
  });
});
