/// <reference lib="dom" />
// The pages of others in a tab, for a program that may not touch them. The page around them can say anything about
// what is where. So this only asks the browser, and the pages that it is about.

import { randomUUID } from 'node:crypto';
import { isSharedSuffix, type Point } from '@matcha/protocol';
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

/**
 * Makes every page in this tab deaf that is not of these sites. A mouse and a keyboard are for the whole window, and a
 * page can move the cursor, or put another page under the mouse, or go there itself, all in the very moment of a
 * press. So nobody can know before where that goes. But where it may not go, nothing hears it. What this gives back
 * makes them hear again.
 */
export async function deafen(page: Page, sites: string[]): Promise<() => Promise<void>> {
  const how = {
    its: sites.map((site) => ({ site, isShared: isSharedSuffix(site) })),
    // Nobody else knows it, so no page can say it.
    word: randomUUID(),
  };
  const everywhere = (say: (frame: Frame) => Promise<unknown>) =>
    Promise.all(
      framesOf(page).map((frame) =>
        soon(
          say(frame).catch(() => {}),
          FRAME_MS,
          undefined,
        ),
      ),
    );
  const coming = await page.addInitScript(hearNothing, how);
  await everywhere((frame) => frame.evaluate(hearNothing, how));
  return async () => {
    await coming.dispose().catch(() => {});
    await everywhere((frame) =>
      frame.evaluate((word) => void dispatchEvent(new Event(word)), how.word),
    );
  };
}

/** Runs inside each page, before its own code does. */
function hearNothing(how: { its: { site: string; isShared: boolean }[]; word: string }): void {
  const isWeb = (address: string) => /^https?:/.test(address);
  const [around = location.href] = location.ancestorOrigins;
  // One without an address of its own belongs to the page that made it.
  const from = [location.href, self.origin].find(isWeb) ?? around;
  const isIts = ({ site, isShared }: { site: string; isShared: boolean }) => {
    const { host, hostname } = new URL(from);
    if (isShared) return [site, `www.${site}`].includes(host);
    return host === site || hostname === site || hostname.endsWith(`.${site}`);
  };
  if (from === 'about:blank' || (isWeb(from) && how.its.some(isIts))) return;
  // All that a mouse or a keyboard does comes as one of these first. A text that is put in at once is a "textInput",
  // and what would write it down is the browser's own answer to that.
  const kinds = [
    ...['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick'],
    ...['contextmenu', 'touchstart', 'touchend', 'keydown', 'keypress', 'keyup', 'textInput'],
    ...['dragstart', 'dragenter', 'dragover', 'drop', 'paste', 'cut', 'copy', 'beforeinput'],
  ];
  const stop = (event: Event) => {
    // What its own code does by itself is its own business.
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const all = { capture: true, passive: false };
  for (const kind of kinds) addEventListener(kind, stop, all);
  const hear = () => {
    for (const kind of kinds) removeEventListener(kind, stop, all);
  };
  addEventListener(how.word, hear, { once: true });
}
