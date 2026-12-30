import { setTimeout as sleep } from 'node:timers/promises';
import type { ElementHandle, Locator, Page } from 'playwright-core';

/** How long it may take until something can be clicked. */
export const ACT_MS = 5_000;

/**
 * Clicks something, and fails only when it could not be clicked. Chromium says that a page got a
 * click when the page is done with it, and that can take longer than anyone waits. The next page is
 * not a part of the click either: its site can be slow.
 */
export async function click(
  thing: Locator | ElementHandle,
  timeout = ACT_MS,
  position?: { x: number; y: number },
): Promise<void> {
  const how = { timeout, noWaitAfter: true, ...(position && { position }) };
  await restOn(thing, how);
  await thing.click(how).catch((error: unknown) => {
    const wasClicked = /(?:performing click action|click action done)[^\n]*\s*$/.test(
      String(error),
    );
    if (!wasClicked || wasGone(error)) throw error;
  });
}

/**
 * Many pages show another picture while the mouse is over an icon. Until that is here, the icon has no size, and
 * a press that comes right then goes next to it. People never see this: their mouse is there long before they press.
 */
async function restOn(
  thing: Locator | ElementHandle,
  how: { timeout: number; position?: { x: number; y: number } },
): Promise<void> {
  const isIcon = (one: Node) =>
    !/[\p{L}\p{N}]/u.test(one.textContent ?? '') &&
    !(one as Element).matches('input, select, textarea');
  if (!(await (thing as ElementHandle).evaluate(isIcon).catch(() => false))) return;
  await thing.hover({ ...how, noWaitAfter: true }).catch(() => {});
}

/** It went away before it was clicked, so no page has heard of this click. Only for a thing that is held. */
export const wasGone = (error: unknown): boolean =>
  /Element is not attached to the DOM/.test(String(error));

/** Presses a key. A page that is busy with it for long has it too. */
export async function press(page: Page, key: string): Promise<void> {
  await Promise.race([page.keyboard.press(key), sleep(ACT_MS)]);
}

export async function pressEnter(page: Page, field: Locator | ElementHandle): Promise<void> {
  await field.focus();
  await press(page, 'Enter');
}

/**
 * Text is put in all at once, and some pages only notice a key: a table that filters while you
 * type, a button that waits for a password. Shift is one that types nothing and moves nothing.
 */
export const hearKey = (page: Page) => page.keyboard.press('Shift').catch(() => {});
