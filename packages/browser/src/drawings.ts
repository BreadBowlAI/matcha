/// <reference lib="dom" />
// Some functions in this file run inside the page.
import { MatchaError } from '@matcha/protocol';
import type { ElementHandle, Frame, Page } from 'playwright-core';
import { FRAME_MS, framesOf, soon } from './loading.ts';

/** In pixels. Smaller ones are icons, or nothing that people can see. */
const SMALLEST = { width: 150, height: 100 };

/**
 * How many charts, maps and the like there are. The text of a page says little about those, and
 * often not even that they are there.
 */
export async function countDrawings(frames: Frame[]): Promise<number> {
  const counts = await Promise.all(
    frames.map((frame) => {
      const count = frame.evaluate(drawingsHere, SMALLEST).then((all) => all.length);
      return soon(
        count.catch(() => 0),
        FRAME_MS,
        0,
      );
    }),
  );
  return counts.reduce((sum, count) => sum + count, 0);
}

/** "d2" is the second one. */
export async function drawingAt(page: Page, name: string): Promise<ElementHandle> {
  let left = Number(name.slice(1));
  for (const frame of framesOf(page)) {
    const work = frame.evaluateHandle(drawingsHere, SMALLEST).catch(() => undefined);
    const list = await soon(work, FRAME_MS, undefined);
    const count = (await list?.evaluate((all) => all.length)) ?? 0;
    const found = await list?.evaluateHandle((all, at) => all[at], left - 1);
    await list?.dispose();
    const one = found?.asElement();
    if (one) return one as ElementHandle;
    left -= count;
  }
  throw new MatchaError('NOT_FOUND', `There is no drawing ${name} here. d1 is the first one.`);
}

/** Runs inside the page. */
function drawingsHere(smallest: { width: number; height: number }): Element[] {
  const spots = [
    [0.5, 0.5],
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ];
  const has = ({ left, right, top, bottom }: DOMRect, x: number, y: number) =>
    x > left && x < right && y > top && y < bottom;
  /** What is next to it, or next to a box that only holds it, and has words in the same place. */
  const wordsOver = (one: Element) => {
    const { width, height } = one.getBoundingClientRect();
    const words: DOMRect[] = [];
    for (let at = one; at.parentElement; at = at.parentElement) {
      const box = at.getBoundingClientRect();
      const isMore = box.width * box.height > 1.5 * width * height;
      if (at !== one && (isMore || getComputedStyle(at).position === 'fixed')) break;
      // Whiteboards have all their buttons in a layer over them, but what you press goes through that.
      const others = [...at.parentElement.children].filter(
        (other) =>
          other !== at &&
          other.textContent?.trim() &&
          getComputedStyle(other).pointerEvents !== 'none',
      );
      words.push(...others.map((other) => other.getBoundingClientRect()));
    }
    return words;
  };
  /** Words lie over most of it, so it only decorates. This is also true after scrolling. */
  const isUnderWords = (one: Element) => {
    const { left, top, width, height } = one.getBoundingClientRect();
    const words = wordsOver(one);
    const covered = spots.filter(([across = 0, down = 0]) =>
      words.some((box) => has(box, left + width * across, top + height * down)),
    );
    return covered.length * 2 > spots.length;
  };
  const isDrawing = (one: Element) => {
    const { width, height } = one.getBoundingClientRect();
    if (width < smallest.width || height < smallest.height) return false;
    if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    // What moves behind a title is not for looking at, and pages say so in these two ways.
    if (one.closest('[aria-hidden=true]') || getComputedStyle(one).pointerEvents === 'none') {
      return false;
    }
    // Most of these are icons and pictures. The ones with words in them are charts and plans.
    if (one.localName === 'svg' && one.querySelectorAll('text').length < 3) return false;
    return !isUnderWords(one);
  };
  const all = [...document.querySelectorAll('canvas, svg')].filter(isDrawing);
  // Many charts are made of layers.
  const isOn = (one: Element, other: Element) => {
    const { left, top, width, height } = one.getBoundingClientRect();
    return has(other.getBoundingClientRect(), left + width / 2, top + height / 2);
  };
  return all.filter((one, at) => !all.slice(0, at).some((other) => isOn(one, other)));
}
