/// <reference lib="dom" />
// Some functions in this file run inside the page.

import { setTimeout as sleep } from 'node:timers/promises';
import { isDrawing, type Spot, spotsIn, type ToHide, type Veil } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import type { Page } from 'playwright-core';
import { drawingAt } from './drawings.ts';
import { around, boxOf, Drawn, lookAt, type Seen } from './drawn.ts';
import { type Image, imagesOf } from './images.ts';
import { FRAME_MS, linesTo, soon } from './loading.ts';
import { inWindow, type Place, placeOfFrame, placesOf, WINDOW } from './places.ts';
import { type Box, paintOver } from './png.ts';
import { toFront } from './quiet.ts';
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
const TRIES = 4;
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
  await tab.ready();
  const { page } = tab;
  await toFront(page);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const window = { x: 0, y: 0, width, height };
  const part = ref === undefined ? undefined : await partOf(tab, ref, window);
  // Nobody waits for what nobody gets to see.
  if (!tab.veil.rules.some(({ hide, linksTo }) => hide === 'image' && !linksTo)) {
    await soon(
      page.evaluate(showPictures, LATE_MS).catch(() => {}),
      2 * LATE_MS,
      undefined,
    );
  }
  const clip = part?.box ?? window;
  const lines = await linesTo(page);
  const shoot = () => page.screenshot({ clip, scale: 'css', timeout: READ_MS });
  let letGo = async () => {};
  try {
    if (ref && isDrawing(ref)) await untilStill(shoot);
    letGo = await holdStill(lines);
    /** Images that moved, and for how many tries each has been still since then. */
    const moving = new Map<string, number>();
    let last: Image[] | undefined;
    for (let times = 0; times < TRIES; times++) {
      await Promise.all([secrets.rememberPasswords(page), tab.findSecrets()]);
      const list = await secrets.toHide();
      const { veil } = tab;
      const look = async () => {
        const { covers, images } = await coversIn(page, lines, list, veil);
        return { covers: covers.filter((one) => meets(one, clip)), images };
      };
      const before = await look();
      const png = await shoot();
      const after = await look();
      // One can be back in the same place by chance. So one that moved has to stay there twice.
      for (const [id, still] of moving) still > 0 ? moving.delete(id) : moving.set(id, still + 1);
      const moved = [last ?? before.images, after.images].flatMap((one) =>
        movedIn(one, before.images),
      );
      for (const id of moved) moving.set(id, 0);
      last = after.images;
      if (JSON.stringify(before.covers) !== JSON.stringify(after.covers)) continue;
      const images = coversOfImages(before.images, after.images, veil, moving);
      if (images.isMoving && times < TRIES - 1) continue;
      const covers = [...after.covers, ...images.covers.filter((one) => meets(one, clip))];
      const boxes = covers.map((one) => ({ ...one, x: one.x - clip.x, y: one.y - clip.y }));
      const names = covers.flatMap(({ name }) => name ?? []);
      return {
        picture: (boxes.length > 0 ? paintOver(png, boxes) : png).toString('base64'),
        hidden: [...new Set(names)],
        notices: [
          ...(part?.notices ?? []),
          ...images.notices,
          ...(names.length < covers.length
            ? ['A page inside this one did not say what is in it, so it is covered.']
            : []),
        ],
      };
    }
  } finally {
    await letGo();
    await Promise.all(lines.map(({ line }) => line.detach().catch(() => {})));
  }
  throw new MatchaError(
    'SITE_CHANGED',
    'Something secret on this page keeps moving, so it can not be covered. Try again in a moment, or take only a part: name what you want to see.',
  );
}

/**
 * What Chromium moves for a page has to wait for the picture. This stops the clock that all of it goes by.
 * To stop each by itself, Chromium has to name them first, and on a slow computer that is too late. The
 * page is not told. Gives back what lets it all go on.
 */
async function holdStill(lines: Lines): Promise<() => Promise<void>> {
  const run = async (playbackRate: number) => {
    const sent = lines.map(({ line }) =>
      soon(line.send('Animation.setPlaybackRate', { playbackRate }), FRAME_MS, undefined),
    );
    await Promise.allSettled(sent);
  };
  await run(0);
  return () => run(1);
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
  const thing = isDrawing(ref) ? await drawingAt(tab.page, ref) : await tab.thing(ref);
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
  const notices = [
    ...(isCut ? [`${ref} is bigger than the window, so this is only a part of it.`] : []),
    `The top left corner of this picture is at:${x},${y} in the window.`,
  ];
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

/** What someone could see in the window, and maybe should not. */
interface Found {
  covers: Cover[];
  /** Which of them to cover is only known when all are there. */
  images: Image[];
}

/** Where the window shows a secret, in the page and in all the pages inside it. */
async function coversIn(page: Page, lines: Lines, list: ToHide[], veil: Veil): Promise<Found> {
  const all = await Promise.all(
    lines.map(async ({ frame, line }, at): Promise<Found> => {
      const read = () => lookAt(line, veil.rules.length > 0, READ_MS);
      if (frame === page.mainFrame()) return foundIn(await read(), WINDOW, list, veil);
      const place = await soon(placeOfFrame(frame), FRAME_MS, undefined).catch(() => undefined);
      if (!place) return { covers: [], images: [] };
      const seen = await soon(read(), FRAME_MS, undefined).catch(() => undefined);
      if (!seen) return { covers: [place.inside], images: [] };
      const { covers, images } = foundIn(seen, place, list, veil);
      return { covers, images: images.map((one) => ({ ...one, id: `${at}/${one.id}` })) };
    }),
  );
  return {
    covers: all.flatMap(({ covers }) => covers),
    images: all.flatMap(({ images }) => images),
  };
}

/** Those that are not where they were, and those that came or went. */
function movedIn(before: Image[], after: Image[]): string[] {
  const placesIn = (all: Image[]) =>
    new Map(all.map(({ id, boxes }) => [id, JSON.stringify(boxes)] as const));
  const [then, now] = [placesIn(before), placesIn(after)];
  const ids = new Set([...then.keys(), ...now.keys()]);
  return [...ids].filter((id) => (then.get(id) ?? '[]') !== (now.get(id) ?? '[]'));
}

/**
 * Those that a manifest hides. One can move while the picture is taken, or come and go, when the page does
 * that by itself. Then nobody can tell where it was in between, so all of its place is covered.
 */
function coversOfImages(
  before: Image[],
  after: Image[],
  veil: Veil,
  moving: Map<string, number>,
): { covers: Cover[]; isMoving: boolean; notices: string[] } {
  const last = new Map(after.map((one) => [one.id, one]));
  const joined = before.map((one) => {
    const now = last.get(one.id);
    last.delete(one.id);
    return { ...one, room: now ? around(one.room, now.room) : one.room };
  });
  const all = [...joined, ...last.values()];
  const images = all.filter((one) => !one.isDrawing);
  const { names, missing } = veil.images(images.map(({ link }) => link));
  const hidden = images.flatMap((one, at) => {
    const name = names[at];
    return name === undefined ? [] : [{ ...one, name }];
  });
  const covers = hidden.flatMap(({ id, name, boxes, room }) =>
    (moving.has(id) ? [room] : boxes).map((box) => ({ ...box, name })),
  );
  const isMoving = hidden.some(({ id }) => moving.has(id));
  const isDrawn = all.some((one) => one.isDrawing && one.boxes.length > 0);
  return {
    ...{ covers, isMoving },
    notices: [
      ...(isMoving
        ? [
            'An image that is hidden keeps moving here, so all of the place that it moves in is covered. To see something there, take only that: name it.',
          ]
        : []),
      ...missing.map(
        (name) =>
          `The manifest of ${veil.whose('image')} hides ${name}, and that is not on this page. So every image is covered.`,
      ),
      ...(isDrawn
        ? ['This page drew something by itself. That is not covered, also if an image is in it.']
        : []),
    ],
  };
}

function foundIn(seen: Seen, root: Place, list: ToHide[], veil: Veil): Found {
  const pages = seen.documents.map((_, at) => new Drawn(seen, at));
  const all = placesOf(pages, root).flatMap((place, at): Found[] => {
    const page = pages[at];
    if (!place || !page) return [];
    const { texts, boxesOf } = textsIn(page);
    const personal = veil.find(texts);
    const names = new Set(personal.map(({ name }) => name));
    const isPersonal = ({ name }: Spot) => names.has(name);
    const covered = (spots: Spot[], where: Place) =>
      spots.flatMap((spot) =>
        boxesOf(spot).map((box) => ({ ...inWindow(box, page, where, EDGE), name: spot.name })),
      );
    // Of a page inside the page all goes for a secret, because then nothing can be off by a bit.
    const whole = place === WINDOW ? WINDOW : { ...place, start: undefined };
    const images = veil.hides('image') ? imagesOf(page) : [];
    return [
      {
        covers: [
          ...covered(spotsIn(texts, list), whole),
          ...covered(names.size > 0 ? spotsIn(texts, personal).filter(isPersonal) : [], place),
        ],
        images: images.map(({ boxes, room, ...image }) => ({
          ...image,
          room: inWindow(room, page, place, 1),
          boxes: boxes.map((box) => inWindow(box, page, place, 1)).filter(isThere),
        })),
      },
    ];
  });
  return {
    covers: all.flatMap(({ covers }) => covers).filter(isThere),
    images: all.flatMap(({ images }) => images),
  };
}

const isThere = ({ width, height }: Box) => width > 0 && height > 0;

/** All that can be read in a page, in the order of the page, and a way back to where it is. */
function textsIn(page: Drawn) {
  const { layout, textBoxes } = page.inner;
  const texts: string[] = [];
  const places: ((spot: Spot) => Box[])[] = [];
  const boxesAt = Map.groupBy(textBoxes.layoutIndex.keys(), (at) => textBoxes.layoutIndex[at] ?? 0);
  for (const [at, text] of layout.text.entries()) {
    if (text < 0) continue;
    texts.push(page.say(text));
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
  for (const [node, text] of fieldsIn(page)) {
    const at = page.atOf(node);
    if (at === undefined) continue;
    texts.push(text);
    places.push(() => [page.boxAt(at)]);
  }
  return { texts, boxesOf: (spot: Spot) => places[spot.at]?.(spot) ?? [] };
}

/** What each field shows. */
function fieldsIn(page: Drawn): Map<number, string> {
  const { nodes } = page.inner;
  const shows = new Map<number, string>();
  const attribute = (node: number, name: string) => page.attributeOf(node, name) ?? '';
  for (const { index, value } of [nodes.inputValue, nodes.textValue].filter((one) => !!one)) {
    for (const [at, node] of index.entries()) {
      // Dots.
      if (attribute(node, 'type').toLowerCase() === 'password') continue;
      shows.set(node, page.say(value[at]) || attribute(node, 'placeholder'));
    }
  }
  for (const node of nodes.optionSelected?.index ?? []) {
    let list = node;
    while (list >= 0 && page.nameOf(list) !== 'SELECT') list = nodes.parentIndex?.[list] ?? -1;
    const text = nodes.parentIndex?.indexOf(node) ?? -1;
    if (list < 0) continue;
    shows.set(list, attribute(node, 'label') || page.say(nodes.nodeValue?.[text]));
  }
  return shows;
}
