/// <reference lib="dom" />
// Some functions in this file run inside the page.

import { setTimeout as sleep } from 'node:timers/promises';
import { isDrawing, type Spot, spotsIn, type ToHide } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import type { CDPSession, Page } from 'playwright-core';
import { drawingAt } from './drawings.ts';
import { FRAME_MS, linesTo, soon } from './loading.ts';
import { type Box, paintOver } from './png.ts';
import type { Secrets } from './secrets.ts';
import type { Tab } from './tab.ts';

/** How long pictures on a page may take. Its text is there before them. */
const LATE_MS = 3_000;
const READ_MS = 10_000;
/** How long it may take to bring something into the window. */
const SCROLL_MS = 1_000;
/** Many charts draw themselves bit by bit, and some never stop moving. */
const DRAW_MS = 3_000;
/** One that looks the same after this long is done. */
const DRAWN_MS = 200;
/** A secret has to stay in its place while the picture is taken. */
const TRIES = 3;
/** Letters can stick out of their box a little. */
const EDGE = 3;

/** What to paint over. Without a name when nobody knows what is there. */
interface Cover extends Box {
  name?: string;
}

/**
 * A picture of what a tab shows, or of one thing there. A picture can not be looked through
 * afterwards, so this asks Chromium where each text is, before and after, and covers the secrets.
 */
export async function takePicture(
  tab: Tab,
  secrets: Secrets,
  ref?: string,
): Promise<{ picture: string; hidden: string[]; notices: string[] }> {
  tab.checkNotPrivate('picture');
  await tab.ready();
  const { page } = tab;
  await page.bringToFront().catch(() => {});
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const window = { x: 0, y: 0, width, height };
  const part = ref === undefined ? undefined : await partOf(tab, ref, window);
  await soon(
    page.evaluate(showPictures, LATE_MS).catch(() => {}),
    2 * LATE_MS,
    undefined,
  );
  const clip = part?.box ?? window;
  const lines = await linesTo(page);
  const shoot = () => page.screenshot({ clip, scale: 'css', timeout: READ_MS });
  try {
    if (ref && isDrawing(ref)) await untilStill(shoot);
    for (let times = 0; times < TRIES; times++) {
      await secrets.rememberPasswords(page);
      const list = await secrets.toHide();
      const look = async () =>
        (await coversIn(page, lines, list)).filter((one) => meets(one, clip));
      const before = await look();
      const png = await shoot();
      const covers = await look();
      if (JSON.stringify(before) !== JSON.stringify(covers)) continue;
      const boxes = covers.map((one) => ({ ...one, x: one.x - clip.x, y: one.y - clip.y }));
      const names = covers.flatMap(({ name }) => name ?? []);
      return {
        picture: (boxes.length > 0 ? paintOver(png, boxes) : png).toString('base64'),
        hidden: [...new Set(names)],
        notices: [
          ...(part?.notices ?? []),
          ...(names.length < covers.length
            ? ['A page inside this one did not say what is in it, so it is covered.']
            : []),
        ],
      };
    }
  } finally {
    await Promise.all(lines.map(({ line }) => line.detach().catch(() => {})));
  }
  throw new MatchaError(
    'SITE_CHANGED',
    'Something secret on this page keeps moving, so it can not be covered. Try again in a moment, or take only a part: name what you want to see.',
  );
}

/** A chart that is only half there tells the wrong story. */
async function untilStill(shoot: () => Promise<Buffer>): Promise<void> {
  let before = await shoot();
  for (const end = Date.now() + DRAW_MS; Date.now() < end; ) {
    await sleep(DRAWN_MS);
    const now = await shoot();
    if (now.equals(before)) return;
    before = now;
  }
}

const meets = (one: Box, other: Box) =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

const isWhole = ({ x, y, width, height }: Box, window: Box) =>
  x >= 0 && y >= 0 && x + width <= window.width && y + height <= window.height;

/** Runs inside the page. Playwright's own way waits for ever in a page that was never in sight. */
const bringHere = (one: Node, isTall: boolean) =>
  (one as Element).scrollIntoView({ block: isTall ? 'start' : 'center', behavior: 'instant' });

/** Brings something into the window. */
async function partOf(tab: Tab, ref: string, window: Box) {
  const thing = isDrawing(ref) ? await drawingAt(tab.page, ref) : await tab.hold(ref);
  const where = () => thing.boundingBox().catch(() => null);
  let box = await where();
  if (!box || !isWhole(box, window)) {
    await tab.loading.watch();
    await thing.evaluate(bringHere, (box?.height ?? 0) > window.height).catch(() => {});
    // A page inside this one has to ask it to scroll, so that takes a moment.
    let before: Box | null = null;
    const isThere = () => box && meets(box, window) && box.x === before?.x && box.y === before.y;
    for (const end = Date.now() + SCROLL_MS; Date.now() < end && !isThere(); await sleep(50)) {
      [before, box] = [box, await where()];
    }
  }
  if (!box || !meets(box, window) || box.width < 1 || box.height < 1) {
    throw new MatchaError('BAD_INPUT', `${ref} can not be seen, so there is nothing to show.`);
  }
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const width = Math.min(window.width, Math.ceil(box.x + box.width)) - x;
  const height = Math.min(window.height, Math.ceil(box.y + box.height)) - y;
  const isCut = box.width - width > 2 || box.height - height > 2;
  const notices = isCut ? [`${ref} is bigger than the window, so this is only a part of it.`] : [];
  return { box: { x, y, width, height }, notices };
}

/** Runs inside the page. Waits for the pictures in sight: many come only when they are. */
async function showPictures(ms: number): Promise<void> {
  const isInSight = ({ top, bottom, left, right }: DOMRect) =>
    bottom > 0 && top < innerHeight && right > 0 && left < innerWidth;
  const late = [...document.images].filter(
    (one) => !one.complete && isInSight(one.getBoundingClientRect()),
  );
  const all = Promise.all(late.map((one) => one.decode().catch(() => {})));
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, ms))]);
}

type Lines = Awaited<ReturnType<typeof linesTo>>;

/** Where the window shows a secret, in the page and in all the pages inside it. */
async function coversIn(page: Page, lines: Lines, list: ToHide[]): Promise<Cover[]> {
  const all = await Promise.all(
    lines.map(async ({ frame, line }): Promise<Cover[]> => {
      if (frame === page.mainFrame()) return coversOf(await read(line), list);
      const place = async () => (await frame.frameElement()).boundingBox();
      const box = await soon(place(), FRAME_MS, null).catch(() => null);
      if (!box) return [];
      const seen = await soon(read(line), FRAME_MS, undefined).catch(() => undefined);
      if (!seen) return [box];
      // Which place in its window that is in ours is hard to tell, so all of it goes.
      return coversOf(seen, list).map(({ name = '' }) => ({ ...box, name }));
    }),
  );
  return all.flat();
}

/** Every text that Chromium draws, and where. Also what no script can see, like closed shadow roots. */
const read = (line: CDPSession) =>
  line.send('DOMSnapshot.captureSnapshot', { computedStyles: [] }, { timeout: READ_MS });

type Seen = Awaited<ReturnType<typeof read>>;
type Inner = Seen['documents'][number];

function coversOf({ documents, strings }: Seen, list: ToHide[]): Cover[] {
  const say = (at = -1) => strings[at] ?? '';
  return documents.flatMap((inner, at) => {
    const { texts, boxesOf } = textsIn(inner, say);
    const spots = spotsIn(texts, list);
    const found = spots.flatMap((spot) =>
      boxesOf(spot).map((box) => ({ ...box, name: spot.name })),
    );
    if (at === 0) return found.map((one) => inWindow(one, inner));
    // The same as for the ones from another site: the whole page inside the page goes.
    const holder = found.length > 0 ? holderOf(documents, at) : undefined;
    return found.flatMap(({ name }) => (holder ? [{ ...holder, name }] : []));
  });
}

/** Chromium counts from the start of the page, and a picture from the start of the window. */
const inWindow = <T extends Box>(one: T, { scrollOffsetX = 0, scrollOffsetY = 0 }: Inner): T => ({
  ...one,
  x: one.x - scrollOffsetX - EDGE,
  y: one.y - scrollOffsetY - EDGE,
  width: one.width + 2 * EDGE,
  height: one.height + 2 * EDGE,
});

/** The box in the page itself that this page is in, also when there are more in between. */
function holderOf(documents: Inner[], at: number): Box | undefined {
  for (const [parent, { nodes }] of documents.entries()) {
    const { index = [], value = [] } = nodes.contentDocumentIndex ?? {};
    const node = index[value.indexOf(at)];
    if (node === undefined) continue;
    if (parent > 0) return holderOf(documents, parent);
    const inner = documents[0] as Inner;
    const box = boxOf(inner.layout.bounds[inner.layout.nodeIndex.indexOf(node)]);
    return box && inWindow(box, inner);
  }
  return undefined;
}

const boxOf = ([x = 0, y = 0, width = 0, height = 0]: number[] = []): Box => ({
  ...{ x, y, width, height },
});

/** All that can be read in a page, in the order of the page, and a way back to where it is. */
function textsIn({ nodes, layout, textBoxes }: Inner, say: (at?: number) => string) {
  const texts: string[] = [];
  const places: ((spot: Spot) => Box[])[] = [];
  const boxesAt = Map.groupBy(textBoxes.layoutIndex.keys(), (at) => textBoxes.layoutIndex[at] ?? 0);
  for (const [at, text] of layout.text.entries()) {
    if (text < 0) continue;
    texts.push(say(text));
    // Of a long text, only the lines that have some of it.
    places.push(({ from, to }) =>
      (boxesAt.get(at) ?? [])
        .filter((one) => {
          const start = textBoxes.start[one] ?? 0;
          return start < to && from < start + (textBoxes.length[one] ?? 0);
        })
        .map((one) => boxOf(textBoxes.bounds[one])),
    );
  }
  // What is typed in a field is in no text, and its place is the field. These go after each other,
  // because some pages have a field for each letter of a code.
  const layoutOf = new Map(layout.nodeIndex.map((node, at) => [node, at]));
  for (const [node, text] of fieldsIn(nodes, say)) {
    const at = layoutOf.get(node);
    if (at === undefined) continue;
    texts.push(text);
    places.push(() => [boxOf(layout.bounds[at])]);
  }
  return { texts, boxesOf: (spot: Spot) => places[spot.at]?.(spot) ?? [] };
}

/** What each field shows. */
function fieldsIn(nodes: Inner['nodes'], say: (at?: number) => string): Map<number, string> {
  const shows = new Map<number, string>();
  const attribute = (node: number, name: string) => {
    const all = nodes.attributes?.[node] ?? [];
    const at = all.findIndex((one, index) => index % 2 === 0 && say(one) === name);
    return at < 0 ? '' : say(all[at + 1]);
  };
  for (const { index, value } of [nodes.inputValue, nodes.textValue].filter((one) => !!one)) {
    for (const [at, node] of index.entries()) {
      // Dots.
      if (attribute(node, 'type').toLowerCase() === 'password') continue;
      shows.set(node, say(value[at]) || attribute(node, 'placeholder'));
    }
  }
  for (const node of nodes.optionSelected?.index ?? []) {
    let list = node;
    while (list >= 0 && say(nodes.nodeName?.[list]) !== 'SELECT')
      list = nodes.parentIndex?.[list] ?? -1;
    const text = nodes.parentIndex?.indexOf(node) ?? -1;
    if (list < 0) continue;
    shows.set(list, attribute(node, 'label') || say(nodes.nodeValue?.[text]));
  }
  return shows;
}
