import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { expect, test, vi } from 'vitest';
import { Loading } from '../src/loading.ts';

test('stops waiting for a site that never answers, and the page from before is still there', {
  timeout: 60_000,
}, async () => {
  const site = createServer((request, response) => {
    if (request.url === '/never') return;
    response.setHeader('content-type', 'text/html');
    response.end('<title>Before</title><button onclick="location = \'/never\'">Go on</button>');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  const { MATCHA_CHROMIUM, MATCHA_UNSAFE_NO_SANDBOX } = process.env;
  const browser = await chromium.launch({
    ...(MATCHA_CHROMIUM ? { executablePath: MATCHA_CHROMIUM } : { channel: 'chromium' }),
    chromiumSandbox: MATCHA_UNSAFE_NO_SANDBOX !== '1',
  });
  try {
    const page = await browser.newPage();
    const gaveUp = vi.fn();
    const loading = new Loading(page, gaveUp, 1000);
    await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
    await loading.settle(3000);
    expect(loading).toMatchObject({ isAway: false, movedOn: false });

    await page.getByRole('button').click({ noWaitAfter: true });
    await vi.waitFor(() => expect(loading).toMatchObject({ isAway: true, movedOn: true }));
    await expect(loading.arrive(100)).rejects.toMatchObject({ code: 'SITE_CHANGED' });
    expect(gaveUp).not.toHaveBeenCalled();
    // Without giving up, this would wait for ever.
    expect(await page.evaluate(() => document.title)).toBe('Before');
    await vi.waitFor(() => expect(gaveUp).toHaveBeenCalledOnce());
    expect(loading.isAway).toBe(false);
  } finally {
    await browser.close();
    site.close().closeAllConnections();
  }
});
