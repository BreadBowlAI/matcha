import type { BrowserContext } from 'playwright-core';
import { expect, test, vi } from 'vitest';
import { putState } from '../src/session.ts';

type State = Parameters<typeof putState>[1];

const stateWith = (rows: string[]): State => {
  const stores = [{ name: 'all', records: rows.map((value, key) => ({ key, value })) }];
  const indexedDB = [{ name: 'kept', version: 1, stores }];
  const place = { origin: 'https://example.com', localStorage: [], indexedDB };
  return { cookies: [], origins: [place] };
};

/** A browser that loses the rows of the first few times. */
function forgetful(times: number) {
  let there = stateWith([]);
  let left = times;
  const setStorageState = vi.fn(async (state: State) => {
    there = left-- > 0 ? stateWith([]) : state;
  });
  const context = { setStorageState, storageState: async () => there };
  return { context: context as unknown as BrowserContext, setStorageState, there: () => there };
}

test('puts a copy in again when a database did not arrive', async () => {
  const { context, setStorageState, there } = forgetful(1);
  await putState(context, stateWith(['Tea', 'Mug']));
  expect(there()).toEqual(stateWith(['Tea', 'Mug']));
  expect(setStorageState).toHaveBeenCalledTimes(2);
});

test('does it once when all of it is there, and not for ever when it never is', async () => {
  const good = forgetful(0);
  await putState(good.context, stateWith(['Tea']));
  expect(good.setStorageState).toHaveBeenCalledTimes(1);
  const bad = forgetful(99);
  await putState(bad.context, stateWith(['Tea']));
  expect(bad.setStorageState).toHaveBeenCalledTimes(3);
});
