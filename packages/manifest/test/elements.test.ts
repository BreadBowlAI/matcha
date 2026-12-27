import { describe, expect, it } from 'vitest';
import { nameFrom, nameInPage, wantedOf } from '../src/elements.ts';
import { type Path, pathOf } from '../src/fields.ts';

const path = (text: string): Path => {
  const found = pathOf(text);
  if (!found) throw new Error(`${text} is not a path.`);
  return found;
};

describe('what to read of a page', () => {
  it('is each selector once, with what is asked inside of it', () => {
    const fields = {
      title: path('(.gem)[](h2)'),
      link: path('(.gem)[](h2)@href'),
      license: path('(tr)[(th)=License](td)'),
      total: path('state.total'),
    };
    expect(wantedOf(fields)).toEqual({
      attributes: [],
      inside: {
        '(.gem)': {
          attributes: [],
          inside: { '(h2)': { attributes: ['@text', '@href'], inside: {} } },
        },
        '(tr)': {
          attributes: [],
          inside: {
            '(th)': { attributes: ['@text'], inside: {} },
            '(td)': { attributes: ['@text'], inside: {} },
          },
        },
      },
    });
    expect(wantedOf({ total: path('state.total') })).toBeUndefined();
  });
});

describe('a name for a part of a page', () => {
  it.each([
    ['(.gem)[](span.gem-card__downloads)', ['12'], 'downloads'],
    ['(.gem)[](a.title)@href', ['https://a.example'], 'link'],
    ['(.gem)[](h3)', ['Rails'], 'title'],
    ['(.gem)[](time)@datetime', ['2026-10-03'], 'date'],
    // The selector says nothing, so what is written there does.
    ['(.gem)[](span.text)', ['v1.2.3', '4.0'], 'version'],
    ['(.gem)[](> p:nth-child(2))', ['€ 9,50', '$3'], 'price'],
    ['(.gem)[](div.box)', ['4.5 out of 5'], 'rating'],
    ['(.gem)[](div.box)', ['Oct 3, 2026', 'May 1, 2020'], 'date'],
    ['(.gem)[](div.box)', ['1,234 downloads', '7 downloads'], 'downloads'],
    ['(.gem)[](div.box)', ['1,234', '7k'], 'count'],
    // A story with a date in it is not a date.
    ['(.gem)[](div.box)', [`On May 1, 2020 ${'it rained and rained '.repeat(5)}`], 'text'],
    ['(.gem)[](> a)', ['Ada'], 'name'],
  ])('%s with %j is %s', (text, texts, name) => {
    expect(nameInPage(path(text), texts)).toBe(name);
  });

  it('is the title for what a row is about', () => {
    expect(nameInPage(path('(li)[](> a)'), ['Rails'], true)).toBe('title');
  });

  it('is what the page calls it', () => {
    expect(nameFrom('Last updated:')).toBe('last_updated');
    expect(nameFrom('3 days')).toBeUndefined();
  });
});
