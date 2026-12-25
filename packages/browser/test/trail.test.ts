import { Page } from '@matcha/blanks';
import { expect, it } from 'vitest';
import { Trail } from '../src/trail.ts';

const page = (text: string) => async () =>
  new Page('https://a.test/', [{ name: 'p', in: -1, nth: 1, text }]);
const click = { do: 'click', on: { role: 'button', name: 'Go' } } as const;
const before = async (trail: Trail) => (await trail.since('/a'))?.page.pieces[0]?.text;

it('knows what a page said right before something was done there', async () => {
  const trail = new Trail();
  await trail.arrive('/a', page('Loading'));
  await trail.arrive('/a', page('Ready'));
  expect(await before(trail)).toBeUndefined();
  trail.add(click);
  await trail.arrive('/a', page('Changed'));
  expect(await before(trail)).toBe('Ready');
});

it('keeps an older look when a new one fails, and nothing after something private', async () => {
  const trail = new Trail();
  await trail.arrive('/a', page('Ready'));
  await trail.arrive('/a', async () => {
    throw new Error('The page is gone.');
  });
  trail.add(click);
  expect(await before(trail)).toBe('Ready');
  trail.end();
  expect(await before(trail)).toBeUndefined();
});

it('has no steps when one was unclear, and learns the next one alone', async () => {
  const trail = new Trail();
  await trail.arrive('/a', page('Ready'));
  trail.add(undefined);
  expect(await trail.since('/a')).toEqual({ page: expect.anything() });
  trail.next();
  await trail.arrive('/a', page('Later'));
  trail.add(click);
  expect((await trail.since('/a'))?.steps).toEqual([click]);
  expect(await before(trail)).toBe('Later');
});
