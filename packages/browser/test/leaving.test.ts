import { chromium, type Page } from 'playwright-core';
import { expect, it, vi } from 'vitest';
import { testHost } from './setup.ts';

/** From now on, the page goes to this address right when someone looks at a thing on it. Only once. */
function leavesTo(page: Page, address: string): void {
  const locator = page.locator.bind(page);
  let isGone = false;
  vi.spyOn(page, 'locator').mockImplementation((...asked) => {
    const thing = locator(...asked);
    if (isGone || !String(asked[0]).startsWith('aria-ref=')) return thing;
    const handles = thing.elementHandles.bind(thing);
    thing.elementHandles = async () => {
      if (isGone) return handles();
      isGone = true;
      const all = await handles();
      await page.goto(address);
      // This is what Playwright says when that happens in the middle.
      await all[0]?.evaluate(() => {});
      throw new Error('Execution context was destroyed, most likely because of a navigation');
    };
    return thing;
  });
}

it('looks again when the whole page goes away while it looks for something', async () => {
  const launch = vi.spyOn(chromium, 'launchPersistentContext');
  const host = await testHost();
  const runner = await host.start({
    environment: { tenant: 'local', id: 'shop', settings: {} },
    ...{ secrets: async () => [], toHide: async () => [], manifests: async () => [] },
    keep: async () => {},
  });
  const context = await launch.mock.results.at(-1)?.value;
  launch.mockRestore();
  await context.route('http://shop.test/**', (route: { fulfill(what: object): Promise<void> }) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Shop</title><button>Buy</button><button>Sell</button>',
    }),
  );
  const { tab, lines } = await runner.open('http://shop.test/before');
  const before = /"Buy" \[(\w+)\]/.exec(lines.join('\n'))?.[1];
  leavesTo(context.pages().at(-1), 'http://shop.test/after');
  const found = await runner.find(tab, 'Buy', 'click', 5000);
  expect(found).toMatchObject({ ref: expect.stringMatching(/^(f\d+)?e\d+$/) });
  expect(found).not.toMatchObject({ ref: before });
  expect((await runner.look(tab)).url).toBe('http://shop.test/after');
  await runner.stop();
});
