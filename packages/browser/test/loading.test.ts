import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { click, wasGone } from '../src/hands.ts';
import { Loading } from '../src/loading.ts';
import { keepQuiet, toFront } from '../src/quiet.ts';
import type { Unseen } from '../src/unseen.ts';

const site = createServer((request, response) => {
  if (request.url === '/never') return;
  if (request.url?.endsWith('.js')) {
    response.setHeader('content-type', 'text/javascript');
    return void response.end(request.url === '/adds.js' ? 'postMessage("Tea")' : '');
  }
  response.setHeader('content-type', 'text/html');
  response.end(`<title>Before</title>
    <button onclick="location = '/never'">Go on</button>
    <button onclick="for (;;);">Get stuck</button>
    <button onclick="setInterval(() => { for (;;); })">Get stuck again and again</button>`);
});
// It takes any line, and never says anything on it.
site.on('upgrade', ({ headers }, socket) => {
  const key = `${headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
  const answer = createHash('sha1').update(key).digest('base64');
  socket.write(
    `HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`,
  );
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

test('does not take a page that has no time to answer for one that refused a form', async () => {
  const { page, loading } = await start();
  await loading.watch();
  await press(page, 'Get stuck');
  expect(await loading.refusal()).toBeUndefined();
  expect(await loading.settle(300)).toBe(true);
  // Now it has the time, and nothing was refused.
  expect(await loading.refusal()).toBeUndefined();
});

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

test('waits for what just faded away, also when it looks too late to see that', async () => {
  const { page, loading } = await start();
  await page.setContent(`<style>#box { transition: opacity 50ms } #box.out { opacity: 0 }</style>
    <div id="box">Are you sure?</div><button onclick="box.className = 'out'">Close</button>`);
  await loading.settle(3000);
  const box = page.locator('#box');
  const faded = box.evaluate(
    (it) =>
      new Promise<void>((resolve) => {
        it.ontransitionend = () => {
          setTimeout(() => it.remove(), 80);
          resolve();
        };
      }),
  );
  await press(page, 'Close');
  // A slow computer is only here by now.
  await faded;
  expect(await loading.settle(3000)).toBe(true);
  expect(await box.count()).toBe(0);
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

test('does not wait for a button that went away before it was clicked', async () => {
  const { page } = await start();
  const button = await page.getByRole('button', { name: 'Go on' }).elementHandle();
  await page.evaluate(() => document.querySelector('button')?.remove());
  if (!button) throw new Error('There is no button.');
  await expect(click(button, 30_000)).rejects.toSatisfy(wasGone);
});

test('says that nothing more comes by itself only when that is sure', async () => {
  const { page, loading } = await start();
  const isDone = async () => {
    // Longer than it has to be still for.
    await page.waitForTimeout(300);
    return loading.isDone(200);
  };
  await loading.isDone(200);
  expect(await isDone()).toBe(true);

  // Text alone counts here, like when something counts down.
  const clock = await page.evaluate(() => {
    const text = document.body.appendChild(new Text());
    return Number(setInterval(() => (text.data = `${Date.now()}`), 20));
  });
  expect(await isDone()).toBe(false);
  await page.evaluate((id) => clearInterval(id), clock);
  expect(await isDone()).toBe(true);

  // On an open line, the site can say something at any time.
  for (const open of [
    'new WebSocket(location.href.replace("http", "ws"))',
    'new EventSource("/never")',
  ]) {
    await page.evaluate(`globalThis.line = ${open}; 0`);
    await vi.waitFor(async () => expect(await loading.isDone(0)).toBe(false));
    expect(await isDone(), open).toBe(false);
    await page.reload();
    await loading.isDone(200);
    expect(await isDone(), open).toBe(true);
  }

  // Whoever did something here waits for what comes of it, and nobody knows how long that takes.
  await loading.watch();
  expect(await isDone()).toBe(false);
});

test('does not wait for the end of a script that all tabs share, because no page hears of that', async () => {
  const { page, loading } = await start();
  const isDone = async () => {
    await loading.isDone(0);
    await page.waitForTimeout(250);
    return loading.isDone(200);
  };
  expect(await isDone()).toBe(true);
  await page.evaluate(() => {
    new SharedWorker('/shared.js');
    new SharedWorker('/shared-too.js', { type: 'module' });
    new Worker('/adds.js').onmessage = ({ data }) => document.body.append(data);
  });
  expect(await loading.settle(5000)).toBe(true);
  // A page hears of its own one, so that one still counts.
  expect(await page.textContent('body')).toContain('Tea');
  // It can tell the page something at any time.
  expect(await isDone()).toBe(false);
  await page.goto('about:blank');
  expect(await loading.settle(3000)).toBe(true);
});

test('still waits for what the last step asked for, when nobody has waited for that yet', async () => {
  const { page, loading } = await start();
  await loading.watch();
  await page.evaluate(() => void fetch('/never'));
  await vi.waitFor(() => expect(loading.asked).toBe(true));
  loading.owes = true;
  await loading.watch();
  expect(await loading.settle(300)).toBe(false);
  // It was waited for now, and some never get an answer.
  await loading.watch();
  expect(await loading.settle(3000)).toBe(true);
});

// What fades away on a page lies over its buttons until it is drawn often enough.
describe.each([false, true])('with a window that nobody may see: %s', (isUnseen) => {
  test('draws a tab as often as before when others are used next to it', async () => {
    const context = await browser.newContext();
    const [mine, other] = [await context.newPage(), await context.newPage()];
    if (isUnseen) keepQuiet(context, {} as Unseen);
    await mine.setContent('<button>Press</button>');
    await toFront(mine);
    await toFront(other);
    // After some clicks on a tab behind another, Chromium draws it once a second.
    for (let times = 0; times < 5; times++) {
      await press(mine, 'Press');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const drawn = await mine.evaluate(async () => {
      let times = 0;
      const next = () => {
        times++;
        requestAnimationFrame(next);
      };
      next();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return times;
    });
    await context.close();
    expect(drawn).toBeGreaterThan(10);
  });
});
