import { setTimeout as sleep } from 'node:timers/promises';
import type { ElementHandle, Locator, Page } from 'playwright-core';

/** How long it may take until something can be clicked. */
export const ACT_MS = 5_000;
/** How long a button that only looks as if nobody can press it may take to change its mind. */
const GREY_MS = 3_000;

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
  const look = () => (thing as ElementHandle).evaluate(whatItIs).catch(() => undefined);
  const { isIcon = false, isOneOfMany = false, isGrey = false } = (await look()) ?? {};
  // Like while a page saves a draft. A press would do nothing then, and people wait. But it can be grey for good.
  for (const end = Date.now() + GREY_MS; isGrey && Date.now() < end; await sleep(50)) {
    if (!(await look())?.isGrey) break;
  }
  if (isIcon) await restOn(thing, how);
  // In a list where several can be picked, a press without this key lets go of all others.
  const modifiers: 'ControlOrMeta'[] = isOneOfMany ? ['ControlOrMeta'] : [];
  await thing.click({ ...how, modifiers }).catch((error: unknown) => {
    const wasClicked = /(?:performing click action|click action done)[^\n]*\s*$/.test(
      String(error),
    );
    if (!wasClicked || wasGone(error)) throw error;
  });
}

/** Runs inside the page. */
function whatItIs(one: Node) {
  const element = one as Element;
  return {
    isIcon:
      !/[\p{L}\p{N}]/u.test(element.textContent ?? '') &&
      !element.matches('input, select, textarea'),
    isOneOfMany: element.matches('select[multiple] option'),
    isGrey: element.closest('button, a, input, [role=button]')?.matches('.disabled') ?? false,
  };
}

/**
 * Many pages show another picture while the mouse is over an icon. Until that is here, the icon has no size, and
 * a press that comes right then goes next to it. People never see this: their mouse is there long before they press.
 */
const restOn = (
  icon: Locator | ElementHandle,
  how: { timeout: number; position?: { x: number; y: number } },
): Promise<void> => icon.hover({ ...how, noWaitAfter: true }).catch(() => {});

/** Picks from a list of the browser itself. Where several can be picked, the others stay as they are. */
export async function pickIn(list: Locator | ElementHandle, label: string): Promise<void> {
  const picked = (one: Node) =>
    one instanceof HTMLSelectElement && one.multiple
      ? [...one.selectedOptions].map(({ index }) => ({ index }))
      : [];
  const others = await (list as ElementHandle).evaluate(picked);
  await list.selectOption([...others, { label }], { timeout: ACT_MS });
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
