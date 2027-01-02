import { expect, test, vi } from 'vitest';
import { steady } from '../src/steady.ts';

const lost = 'page.goto: net::ERR_CONNECTION_RESET at https://shop.example/teas';
const late =
  'page.goto: Navigation to "https://shop.example/teas" is interrupted by another navigation to "chrome-error://chromewebdata/"';
/** Goes wrong in these ways, one after the other, and then it works. */
const after = (...all: string[]) =>
  vi.fn(async () => {
    const wrong = all.shift();
    if (wrong) throw new Error(wrong);
    return 'Tea';
  });

test('asks again when the connection was lost, but not for ever', async () => {
  expect(await steady(after(lost, lost))).toBe('Tea');
  await expect(steady(after(lost, lost, lost))).rejects.toThrow('ERR_CONNECTION_RESET');
  const once = after('page.goto: net::ERR_NAME_NOT_RESOLVED');
  await expect(steady(once)).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  expect(once).toHaveBeenCalledOnce();
});

test('goes on when the page that says so comes late, and gets in the way of the next try', async () => {
  // That try never got to the site, so it does not count.
  expect(await steady(after(lost, late, lost, late))).toBe('Tea');
  // Or Chromium asks for the same page again, by itself.
  const again = late.replace('chrome-error://chromewebdata/', 'https://shop.example/teas');
  expect(await steady(after(lost, again))).toBe('Tea');
  // Or both, right after each other.
  expect(await steady(after(lost, late, again))).toBe('Tea');
  await expect(steady(after(lost, ...Array(9).fill(again)))).rejects.toThrow('interrupted');
  const other = late.replace('chrome-error://chromewebdata/', 'https://shop.example/login');
  await expect(steady(after(other))).rejects.toThrow('interrupted');
});
