/// <reference lib="dom" />
// `insideOf` runs in the page.

import type { ElementHandle, Frame } from 'playwright-core';
import { common, type Drawn, EVERYWHERE, grown } from './drawn.ts';
import type { Box } from './png.ts';

/** Where a page is in the window. */
export interface Place {
  /** All that can be seen of it is in here. */
  inside: Box;
  /** Where it begins. Not known when it is turned, or made bigger or smaller. */
  start: { x: number; y: number } | undefined;
}

/** For the page itself. */
export const WINDOW: Place = { inside: EVERYWHERE, start: { x: 0, y: 0 } };

/** Where something in a page is in the window. All of the page, when nobody can tell. */
export function inWindow(box: Box, { inner }: Drawn, { inside, start }: Place, edge: number): Box {
  if (!start) return grown(inside, edge);
  const x = start.x + box.x - (inner.scrollOffsetX ?? 0);
  const y = start.y + box.y - (inner.scrollOffsetY ?? 0);
  return common(grown({ ...box, x, y }, edge), grown(inside, edge));
}

/** The places of pages, of which each but the first is in another one. Nothing for one that is not shown. */
export function placesOf(pages: Drawn[], root: Place): (Place | undefined)[] {
  const holders = new Map(
    pages.flatMap((page) => {
      const { index = [], value = [] } = page.inner.nodes.contentDocumentIndex ?? {};
      return value.map((inner, at) => [inner, { page, node: index[at] ?? -1 }] as const);
    }),
  );
  const placeOf = (at: number): Place | undefined => {
    const holder = holders.get(at);
    if (at === 0 || !holder) return at === 0 ? root : undefined;
    const outer = placeOf(pages.indexOf(holder.page));
    return outer && placeIn(outer, holder.page, holder.node);
  };
  return pages.map((_, at) => placeOf(at));
}

function placeIn(outer: Place, page: Drawn, node: number): Place | undefined {
  const at = page.atOf(node);
  if (at === undefined) return undefined;
  const box = inWindow(page.boxAt(at), page, outer, 0);
  // Nobody asked how it looks.
  if (page.styleOf(at, 'display') === '') return { inside: box, start: undefined };
  if (!page.isSeen(node)) return undefined;
  const chain = page.chainOf(node).filter((one) => page.nameOf(one) !== '#document');
  const drawn = chain.flatMap((one) => page.atOf(one) ?? []);
  const isUpright = drawn.every((one) => page.isUpright(one) && page.styleOf(one, 'zoom') === '1');
  if (!outer.start || !isUpright) return { inside: box, start: undefined };
  const [left = 0, top = 0] = ['left', 'top'].map((side) =>
    ['border-*-width', 'padding-*']
      .map((style) => Number.parseFloat(page.styleOf(at, style.replace('*', side))))
      .reduce((sum, one) => sum + one, 0),
  );
  const { x, y } = page.boxAt(at);
  return {
    inside: box,
    start: {
      x: outer.start.x + x - (page.inner.scrollOffsetX ?? 0) + left,
      y: outer.start.y + y - (page.inner.scrollOffsetY ?? 0) + top,
    },
  };
}

/** The place of a page from another site, which Chromium keeps apart. */
export async function placeOfFrame(frame: Frame): Promise<Place | undefined> {
  const holder = (await frame.frameElement()) as ElementHandle<HTMLElement>;
  const box = await holder.boundingBox();
  if (!box) return undefined;
  const { width, height, left, top, isSeen, isUpright } = await holder.evaluate(insideOf);
  if (!isSeen) return undefined;
  const isSame = Math.abs(width - box.width) < 1 && Math.abs(height - box.height) < 1;
  const start = isSame && isUpright ? { x: box.x + left, y: box.y + top } : undefined;
  return { inside: box, start };
}

/** Runs inside the page. Where in its own box the page inside it begins. */
function insideOf(holder: HTMLElement) {
  let isUpright = true;
  let isSeen = getComputedStyle(holder).visibility === 'visible';
  for (let one: Element | null = holder; one; one = one.parentElement) {
    const { transform, rotate, scale, opacity } = getComputedStyle(one);
    isSeen &&= opacity !== '0';
    isUpright &&= /^(?:none$|matrix\(1, 0, 0, 1, )/.test(transform);
    isUpright &&= rotate === 'none' && scale === 'none';
  }
  const { paddingLeft, paddingTop } = getComputedStyle(holder);
  return {
    ...{ width: holder.offsetWidth, height: holder.offsetHeight, isSeen, isUpright },
    left: holder.clientLeft + Number.parseFloat(paddingLeft),
    top: holder.clientTop + Number.parseFloat(paddingTop),
  };
}
