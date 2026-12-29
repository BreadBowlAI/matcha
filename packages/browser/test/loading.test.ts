import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { click } from '../src/hands.ts';
import { Loading } from '../src/loading.ts';

const site = createServer((request, response) => {
  if (request.url === '/never') return;
  response.setHeader('content-type', 'text/html');
  response.end(`<title>Before</title>
    <button onclick="location = '/never'">Go on</button>
    <button onclick="for (;;);">Get stuck</button>
    <button onclick="setInterval(() => { for (;;); })">Get stuck again and again</button>`);
});
let address = '';
let browser: Browser;

beforeAll(async () => {
  await once(site.listen(0, '127.0.0.1'), 'listening');
  address = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const { MATCHA_CHROMIUM, MATCHA_UNSAFE_NO_SANDBOX } = process.env;
  browser = await chromium.launch({
    ...(MATCHA_CHROMIUM ? { executablePath: MATCHA_CHROMIUM } : { channel: 'chromium' }),
    chromiumSandbox: MATCHA_UNSAFE_NO_SANDBOX !== '1',
  });
});

afterAll(async () => {
  await browser.close();
  site.close().closeAllConnections();
});

/** A page where everything takes its time, and a Loading that has little of it. */
async function start(): Promise<{ page: Page; loading: Loading; say: ReturnType<typeof vi.fn> }> {
  const page = await browser.newPage();
  const say = vi.fn();
  const loading = new Loading(page, say, { giveUpMs: 1000, patienceMs: 1000 });
  await page.goto(address);
  await loading.settle(3000);
  return { page, loading, say };
}

const press = (page: Page, name: string) =>
  click(page.getByRole('button', { name, exact: true }), 1000);

test('stops waiting for a site that never answers, and the page from before is still there', async () => {
  const { page, loading, say } = await start();
  expect(loading).toMatchObject({ isAway: false, movedOn: false });
  await press(page, 'Go on');
  await vi.waitFor(() => expect(loading).toMatchObject({ isAway: true, movedOn: true }));
  await expect(loading.arrive(100)).rejects.toMatchObject({ code: 'SITE_CHANGED' });
  expect(say).not.toHaveBeenCalled();
  // Without giving up, this would wait for ever.
  expect(await page.evaluate(() => document.title)).toBe('Before');
  await vi.waitFor(() => expect(say).toHaveBeenCalledOnce());
  expect(say).toHaveBeenCalledWith(expect.stringContaining('did not answer for a minute'));
  expect(loading.isAway).toBe(false);
});

test('stops the code of a page that is stuck in it, and says so', async () => {
  const { page, loading, say } = await start();
  await press(page, 'Get stuck');
  expect(await loading.settle(300)).toBe(true);
  expect(say.mock.calls).toEqual([[expect.stringContaining('stuck in its own code')]]);
  expect(await page.title()).toBe('Before');

  // Whoever leaves does not need to hear about it.
  await press(page, 'Get stuck');
  await loading.leave();
  await page.goto(address);
  expect(say).toHaveBeenCalledOnce();
});

test('says what to do about a page that can not be helped', async () => {
  const { page, loading } = await start();
  await press(page, 'Get stuck again and again');
  await expect(loading.settle(300)).rejects.toMatchObject({
    message: expect.stringContaining('Close this tab'),
  });
  await page.close();
});

test('waits for what a page does when a key comes up, also when that takes a while', async () => {
  const { page, loading } = await start();
  await page.evaluate(() => {
    addEventListener('keyup', () => setTimeout(() => document.body.append('Heard'), 250));
  });
  await loading.watch();
  await page.keyboard.down('Shift');
  // Like on a slow machine.
  await page.waitForTimeout(200);
  await page.keyboard.up('Shift');
  await loading.settle(3000);
  expect(await page.textContent('body')).toContain('Heard');
  await page.close();
});
