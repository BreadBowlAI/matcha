// The pages of others inside of a page, for who may not touch them. The page around them can say anything about
// what is where. So this only asks the browser, and the pages that it is about.

import type { Point } from '@matcha/protocol';
import type { Frame, Page } from 'playwright-core';
import { FRAME_MS, framesOf, soon } from './loading.ts';

/** The address of the page in there. One that has none of its own belongs to the page that made it. */
export function addressOf(frame: Frame): string {
  const parent = frame.parentFrame();
  return /^https?:/.test(frame.url()) || !parent ? frame.url() : addressOf(parent);
}

/** The first one that the next key would go to, or the mouse at any of these places. */
export async function otherAt(
  page: Page,
  at: 'focus' | Point[],
  isIts: (address: string) => boolean,
): Promise<string | undefined> {
  const others = framesOf(page).filter((frame) => !isIts(addressOf(frame)));
  const isThere = (frame: Frame) => (at === 'focus' ? hasFocus(frame) : isUnder(frame, at));
  // Without an answer it could be that one.
  const found = await Promise.all(others.map((one) => soon(isThere(one), FRAME_MS, true)));
  const other = others[found.indexOf(true)];
  return other && addressOf(other);
}

const hasFocus = (frame: Frame) => frame.evaluate(() => document.hasFocus()).catch(() => true);

/** Also when something else lies over it, because that can be gone a moment later. */
async function isUnder(frame: Frame, at: Point[]): Promise<boolean> {
  // The page itself is everywhere.
  if (!frame.parentFrame()) return true;
  try {
    const box = await (await frame.frameElement()).boundingBox();
    if (!box) return false;
    const isIn = (one: number, from: number, size: number) => one >= from && one <= from + size;
    return at.some(({ x, y }) => isIn(x, box.x, box.width) && isIn(y, box.y, box.height));
  } catch {
    // It went away meanwhile, or nobody can tell.
    return !frame.isDetached();
  }
}
