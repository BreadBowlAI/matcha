import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { deafen } from '../src/others.ts';

/** All that can hold a cursor. `it` is where the text would be. */
const PLACES: Record<string, string> = {
  field: '<input id="it">',
  'field for more': '<textarea id="it"></textarea>',
  'field for a number': '<input id="it" type="number">',
  'field for a password': '<input id="it" type="password">',
  'box to write in': '<div id="it" contenteditable>a</div>',
  'page to write in': '<p id="it">a</p><script>document.designMode = "on"</script>',
  'field in a part of its own': `<div id="host"></div><script>
    const part = host.attachShadow({ mode: 'closed' }); part.innerHTML = '<input>'; window.it = part.firstChild;</script>`,
  'dialog in a part of its own': `<div id="host"></div><script>
    const part = host.attachShadow({ mode: 'closed' }); part.innerHTML = '<dialog><input></dialog>';
    part.firstChild.showModal(); window.it = part.querySelector('input');</script>`,
  'field in a dialog': '<dialog id="box"><input id="it"></dialog><script>box.showModal()</script>',
  'field in a dialog that a button opened': `<dialog id="box"><input id="it"></dialog>
    <button commandfor="box" command="show-modal" id="opens">Open</button><script>opens.click()</script>`,
  'field with a key of its own': `<input id="it"><button accesskey="b" onclick="it.value += 'b'">b</button>`,
};

const site = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url ?? '', 'http://a.test');
  const name = searchParams.get('name') ?? '';
  response.setHeader('content-type', 'text/html');
  const other = `http://localhost:${port}/other?name=${encodeURIComponent(name)}`;
  if (pathname !== '/other')
    return void response.end(`<iframe id="inside" src="${other}"></iframe>`);
  response.end(`<button style="position: fixed; inset: 60px 0 0">Press</button>${PLACES[name]}<script>
    const count = { presses: 0 };
    document.querySelector('button').onclick = () => { count.presses++; };
    const hold = () => {
      it.focus();
      if (!('value' in it)) getSelection().selectAllChildren(it);
    };
    hold();
    onmessage = hold;
  </script>`);
});
let port = 0;
let browser: Browser;

beforeAll(async () => {
  await once(site.listen(0), 'listening');
  port = (site.address() as AddressInfo).port;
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

declare const inside: HTMLIFrameElement;
declare const it: HTMLInputElement;
declare const count: { presses: number };

/** Gives the cursor to the page inside, and does something in that very moment. */
async function attack(page: Page): Promise<void> {
  for (const isAgain of [false, true]) {
    await page.evaluate((isAgain) => {
      inside.focus();
      if (isAgain) inside.contentWindow?.postMessage('', '*');
    }, isAgain);
    await page.keyboard.insertText('12');
    await page.keyboard.press('3');
    await page.keyboard.press('Alt+KeyB');
  }
  await page.mouse.click(60, 120);
}

describe.concurrent('the page of another site', () => {
  for (const [name, isLate] of Object.keys(PLACES).flatMap((one) => [
    [one, false] as const,
    [one, true] as const,
  ])) {
    test(`hears nothing in a ${name}${isLate ? ', also when it was there before' : ''}`, async ({
      expect,
    }) => {
      const page = await browser.newPage();
      const start = () => deafen(page, [`127.0.0.1:${port}`]);
      const early = isLate ? undefined : start();
      await early;
      await page.goto(`http://127.0.0.1:${port}/?name=${encodeURIComponent(name)}`);
      const frame = page.frames()[1];
      const holds = () =>
        frame?.evaluate(() => [it.value ?? it.textContent, count.presses] as const);
      await expect.poll(holds).toBeDefined();
      const before = await holds();
      const hear = await (early ?? start());
      await attack(page);
      // What was on its way is there after this.
      await page.waitForTimeout(100);
      expect(await holds()).toEqual(before);
      await hear();
      await attack(page);
      await expect.poll(async () => (await holds())?.[0]).not.toBe(before?.[0]);
      await page.close();
    });
  }
});
