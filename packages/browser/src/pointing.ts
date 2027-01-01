/// <reference lib="dom" />
// Some functions in this file run inside the page.

import { setTimeout as sleep } from 'node:timers/promises';
import { MatchaError, type Point, sameSite } from '@matcha/protocol';
import type { ElementHandle, Page } from 'playwright-core';
import { framesOf } from './loading.ts';

/** Moves of the mouse from one place to the next. Many pages want to see it come. */
const MOVES = 12;
/** Some pages take a moment to notice that something is held, or where it is now. */
const NOTICE_MS = 40;
/** Pages inside pages. */
const MOST_INSIDE = 5;

/** A place that is outside of the window is one that nobody could have seen in a picture of it. */
function check(page: Page, { x, y }: Point): void {
  const { width, height } = page.viewportSize() ?? { width: Infinity, height: Infinity };
  if (x < width && y < height) return;
  throw new MatchaError(
    'BAD_INPUT',
    `at:${x},${y} is outside of the window. That is ${width} wide and ${height} high.`,
  );
}

export async function pressAt(page: Page, at: Point): Promise<void> {
  check(page, at);
  await page.mouse.click(at.x, at.y);
}

/**
 * Some pages take their buttons away while someone types or watches, and show them again once the mouse moves. So
 * this moves it a little, in the middle of the window, as a person does without thinking.
 */
export async function moveMouse(page: Page): Promise<void> {
  const size =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  const [x, y] = [size.width / 2, size.height / 2];
  await page.mouse.move(x - MOVES * 4, y - MOVES * 4);
  await page.mouse.move(x, y, { steps: MOVES });
  await sleep(NOTICE_MS);
}

/**
 * Presses at the first place, goes along the others, and lets go at the last. This moves things on one
 * site, and never text: Chromium would carry what is selected to anywhere, also to another site, and a
 * part of a secret is nothing that anybody would know as one. For the same reason there is no copy and paste.
 */
export async function dragAlong(page: Page, along: Point[]): Promise<void> {
  for (const one of along) check(page, one);
  const [from, ...others] = along;
  if (!from) return;
  const [start = '', ...rest] = await Promise.all(along.map((one) => addressAt(page, one)));
  const other = rest.find((one) => !sameSite(one, start));
  if (other !== undefined) {
    const [here, there] = [start, other].map((one) => new URL(one).host);
    throw new MatchaError(
      'NOT_ALLOWED',
      `That goes from ${here} to ${there}, which is a page inside this one. What is on one site stays there.`,
    );
  }
  await Promise.all(framesOf(page).map((frame) => frame.evaluate(selectNothing).catch(() => {})));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await sleep(NOTICE_MS);
    for (const { x, y } of others) {
      await page.mouse.move(x, y, { steps: MOVES });
      // Chromium only tells a page where the mouse is now, so without this a line would miss its corners.
      await sleep(NOTICE_MS);
    }
    // Where it is let go counts, and some pages only look at that when the mouse moves there once more.
    const last = others.at(-1) ?? from;
    await page.mouse.move(last.x, last.y);
    await sleep(NOTICE_MS);
  } finally {
    await page.mouse.up();
  }
}

/** The address of the page that is there, which can be one inside the page. */
async function addressAt(page: Page, at: Point): Promise<string> {
  let frame = page.mainFrame();
  let { x, y } = at;
  for (let deep = 0; deep < MOST_INSIDE; deep++) {
    const found = await frame.evaluateHandle(frameAt, { x, y }).catch(() => undefined);
    const holder = found?.asElement() as ElementHandle<Element> | null | undefined;
    const inside = await holder?.contentFrame();
    const box = inside && (await holder?.boundingBox());
    await found?.dispose();
    if (!inside || !box) break;
    frame = inside;
    [x, y] = [at.x - box.x, at.y - box.y];
  }
  // One without an address of its own belongs to the page that made it.
  for (let up = frame; ; ) {
    const parent = up.parentFrame();
    if (/^https?:/.test(up.url()) || !parent) return up.url();
    up = parent;
  }
}

/** Runs inside the page. */
function frameAt({ x, y }: Point): Element | null {
  let over = document.elementFromPoint(x, y);
  while (over?.shadowRoot) {
    const inner = over.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === over) break;
    over = inner;
  }
  return over instanceof HTMLIFrameElement || over instanceof HTMLFrameElement ? over : null;
}

/** Runs inside the page. */
function selectNothing(): void {
  getSelection()?.removeAllRanges();
  for (const field of document.querySelectorAll('input, textarea')) {
    const one = field as HTMLInputElement | HTMLTextAreaElement;
    // Only fields with text have this. The others say no.
    if (one.selectionStart === null || one.selectionStart === one.selectionEnd) continue;
    one.setSelectionRange(one.selectionEnd, one.selectionEnd);
  }
}
