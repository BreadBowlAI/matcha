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
  await thing.click(how).catch((error: unknown) => {
    const wasClicked = /(?:performing click action|click action done)[^\n]*\s*$/.test(
      String(error),
    );
    if (!wasClicked || wasGone(error)) throw error;
  });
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
