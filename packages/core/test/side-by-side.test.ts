import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { sideBySide } from '../src/side-by-side.ts';

describe('working side by side', () => {
  it('answers in order, and is never at one site with more than four', async () => {
    const busy = new Map<string, number>();
    const most = new Map<string, number>();
    const items = Array.from({ length: 30 }, (_, at) => ({ at, site: at % 3 ? 'big' : 'small' }));
    const done = await sideBySide(
      items,
      ({ site }) => site,
      async ({ at, site }) => {
        const now = (busy.get(site) ?? 0) + 1;
        busy.set(site, now);
        most.set(site, Math.max(most.get(site) ?? 0, now));
        await sleep((at * 7) % 11);
        busy.set(site, now === 0 ? 0 : (busy.get(site) ?? 1) - 1);
        return at;
      },
    );
    expect(done).toEqual(items.map(({ at }) => at));
    expect([...most.values()]).toEqual([4, 4]);
  });

  it('starts nothing new after something went wrong', async () => {
    let started = 0;
    const work = async () => {
      started += 1;
      await sleep(1);
      throw new Error('No.');
    };
    await expect(sideBySide(Array(20).fill('a'), String, work)).rejects.toThrow('No.');
    expect(started).toBe(4);
  });
});
