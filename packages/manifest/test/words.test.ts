import { describe, expect, it } from 'vitest';
import { PageWords } from '../src/words.ts';

const now = Date.parse('2026-12-27T12:00:00Z');
const page = (...lines: string[]) =>
  new PageWords(lines, { url: 'https://shop.example/teas?q=x', now });
const isOn = (value: string, ...lines: string[]) => {
  const words = page(...lines);
  return words.find(words.said(value)) !== undefined;
};

describe('the words of a page', () => {
  it.each([
    ['Green <em>Tea</em>', 'link "green tea" [e4] -> /green'],
    ['18843', '18,843 sold'],
    ['4688209', '4.7M downloads'],
    ['1812', '1.8k points'],
    ['2026-10-03T14:51:11.000Z', 'Updated Oct 3, 2026'],
    ['2026-10-03T14:51:11.000Z', 'Updated 3 October 2026'],
    ['2026-12-24T14:51:11.000Z', 'Updated 3 days ago'],
    [String(now / 1000 - 3600), 'sent 1 hour ago'],
    [
      'A very long story about tea that goes on for longer than what fits on the page of a shop',
      'A very long story about tea that goes on for longer than…',
    ],
  ])('say %s as %s', (value, line) => {
    expect(isOn(value, `text "${line}"`)).toBe(true);
  });

  it('do not say half of a word, or something else', () => {
    expect(isOn('tea', 'text "teapot"')).toBe(false);
    expect(isOn('184', 'text "18,843"')).toBe(false);
    expect(isOn('e4', 'link "Tea" [e4] -> /green')).toBe(false);
  });

  it('know where each link leads', () => {
    const words = page('link "Green tea" [e4] -> /green', 'link "Else" [e5] -> https://a.example/');
    expect(words.links).toEqual([
      { at: 3, to: 'https://shop.example/green' },
      { at: 5, to: 'https://a.example/' },
    ]);
  });

  it('take two ways to write a number for the same', () => {
    const words = page();
    expect(words.said('1,234,567').key).toBe(words.said('1234567').key);
    expect(words.said('1234').key).not.toBe(words.said('1235').key);
  });
});
