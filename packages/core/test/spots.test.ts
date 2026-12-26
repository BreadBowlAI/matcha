import { describe, expect, it } from 'vitest';
import { spotsIn } from '../src/spots.ts';

const secrets = [{ name: 'shop', value: 'kX7pQ2mN9rT4' }];
const shows = (...texts: string[]) =>
  spotsIn(texts, secrets).map(({ name, at, from, to }) => [name, texts[at]?.slice(from, to)]);

describe('spotsIn', () => {
  it('finds a secret in one text, and says where', () => {
    expect(spotsIn(['Key', 'It is kX7pQ2mN9rT4 now'], secrets)).toEqual([
      { name: 'shop', at: 1, from: 6, to: 18 },
    ]);
    expect(shows('Nothing here', '', 'kX7pQ2mN')).toEqual([]);
  });

  it('finds one the way that people read it', () => {
    // In parts, like code with colours, or a code with a field for each letter.
    expect(shows('Key: kX7p', 'Q2mN', '9rT4.')).toEqual([
      ['shop', 'kX7p'],
      ['shop', 'Q2mN'],
      ['shop', '9rT4'],
    ]);
    expect(shows('KX7P Q2MN 9RT4')).toEqual([['shop', 'KX7P Q2MN 9RT4']]);
    expect(shows('kX7pQ2mN9rT4 and kX7pQ2mN9rT4')).toHaveLength(2);
  });

  it('finds what looks like a key, but not words that begin like one', () => {
    const key = `sk-ant-api03-${'aB3dE5gH7jK9'.repeat(4)}`;
    expect(shows(`Your key is ${key}`).map(([, text]) => text)).toContain(key);
    expect(shows('sk-ant-api03-', 'aB3dE5gH7jK9'.repeat(4)).length).toBeGreaterThan(1);
    expect(shows('task-list of the risk-averse, on my desk-top')).toEqual([]);
    expect(shows('Go to /?access_token=kX9pQ2mN9rT4vW8z next')).toEqual([
      ['something called a token or password', 'kX9pQ2mN9rT4vW8z'],
    ]);
  });
});
