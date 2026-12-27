import { common, type Drawn, EVERYWHERE, without } from './drawn.ts';
import type { Box } from './png.ts';

/** An image on a page, or a drawing. */
export interface Image {
  /** The same in the next look at the same page. */
  id: string;
  /** Where the link leads that it is in. */
  link: string | undefined;
  /** What a page drew by itself. Nobody can tell what is on it. */
  isDrawing: boolean;
  /** Where someone can see it. In parts, when something else is in front of it. */
  boxes: Box[];
  /** All of the place that it could move around in without going out of sight. */
  room: Box;
}

/** Smaller ones only count visitors. */
const SMALLEST = 3;
const NAMES = /^(?:IMG|VIDEO|EMBED|OBJECT|CANVAS|image)$/;
/** Small signs are often written into the page like this, and those are part of its look. */
const PAINTED = /url\((?!["']?(?:data:image\/svg|#))/;

/** All images in a page, in the order of the page. */
export function imagesOf(page: Drawn): Image[] {
  const { nodes, layout } = page.inner;
  let fronts: Front[] | undefined;
  return layout.nodeIndex.flatMap((node, at): Image[] => {
    const name = page.nameOf(node);
    const isPainted = ['background-image', 'content', 'border-image-source'].some((style) =>
      PAINTED.test(page.styleOf(at, style)),
    );
    const isImage =
      (NAMES.test(name) && !nodes.contentDocumentIndex?.index.includes(node)) ||
      (name === 'INPUT' && page.attributeOf(node, 'type')?.toLowerCase() === 'image');
    if (!isPainted && !isImage) return [];
    const chain = page.chainOf(node);
    const image = {
      id: String(nodes.backendNodeId?.[node]),
      link: linkOf(page, chain),
      isDrawing: name === 'CANVAS' && !isPainted,
      room: seenPart(page, node, at, EVERYWHERE),
    };
    if (!page.isSeen(node)) return [{ ...image, boxes: [] }];
    // What is behind a whole page is behind all of the window, however small the page.
    if (page.isPage(node)) return [{ ...image, boxes: [EVERYWHERE] }];
    let boxes = [seenPart(page, node, at)];
    fronts ??= frontsOf(page);
    const order = layout.paintOrders?.[at] ?? 0;
    for (const front of fronts) {
      if (front.order <= order || chain.includes(front.root)) continue;
      for (const hole of front.boxes) boxes = boxes.flatMap((box) => without(box, hole));
    }
    const isBig = ({ width, height }: Box) => width >= SMALLEST && height >= SMALLEST;
    return [{ ...image, boxes: boxes.filter(isBig) }];
  });
}

function linkOf(page: Drawn, chain: number[]): string | undefined {
  const href = chain
    .filter((one) => page.nameOf(one).toUpperCase() === 'A')
    .map((one) => page.attributeOf(one, 'href') ?? page.attributeOf(one, 'xlink:href'))
    .find((one) => one !== undefined);
  if (href === undefined) return undefined;
  const { baseURL, documentURL } = page.inner;
  return URL.parse(href, page.say(baseURL) || page.say(documentURL))?.href;
}

/** What is left of it inside all that it is in. When in doubt, more. */
function seenPart(page: Drawn, node: number, at: number, all = page.boxAt(at)): Box {
  let box = all;
  let position = page.styleOf(at, 'position');
  for (const parent of page.chainOf(node).slice(1)) {
    const its = page.atOf(parent);
    if (its === undefined) continue;
    if (position === 'fixed' || page.isPage(parent)) break;
    const itsPosition = page.styleOf(its, 'position');
    // Something like this is only held by what has a position too.
    if (position === 'absolute' && itsPosition === 'static') continue;
    if (page.cuts(its)) box = common(box, page.boxAt(its));
    position = itsPosition;
  }
  return box;
}

/** Something in front of the rest, that lets nothing through. */
interface Front {
  /** What it stands in front with. What is in there too is not behind it. */
  root: number;
  order: number;
  boxes: Box[];
}

/** A colour that lets nothing through. */
const SOLID = /^(?:rgb|oklch|oklab|lch|lab|color)\([^/]*\)$/;
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/**
 * Like a bar that stays, or a dialog. Those would be of no use with covers on them, for what is behind
 * them. When in doubt it is none: then more is covered than has to be.
 */
function frontsOf(page: Drawn): Front[] {
  const { nodes, layout } = page.inner;
  const shadows = new Set(nodes.shadowRootType?.index.map((root) => nodes.parentIndex?.[root]));
  const isPlain = (one: number) =>
    page.styleOf(one, 'opacity') === '1' &&
    page.isUpright(one) &&
    ['filter', 'clip-path', 'mask-image'].every((style) => page.styleOf(one, style) === 'none') &&
    page.styleOf(one, 'mix-blend-mode') === 'normal' &&
    !page.styleOf(one, 'z-index').startsWith('-');
  return layout.nodeIndex.flatMap((node, at): Front[] => {
    if (!SOLID.test(page.styleOf(at, 'background-color')) || !page.isBlock(at)) return [];
    if (page.styleOf(at, 'visibility') !== 'visible') return [];
    const chain = page.chainOf(node).filter((one) => !page.isPage(one));
    // Nobody can tell between what the things in a shadow root end up.
    if (chain.some((one) => shadows.has(one))) return [];
    const drawn = chain.flatMap((one) => page.atOf(one) ?? []);
    if (!drawn.every(isPlain)) return [];
    const isPlaced = (one: number) => {
      const its = page.atOf(one);
      return its !== undefined && page.styleOf(its, 'position') !== 'static';
    };
    const root = chain.find(isPlaced);
    if (root === undefined) return [];
    const cutting = drawn.slice(1).filter((one) => page.cuts(one));
    const box = cutting.map((one) => page.boxAt(one)).reduce(common, page.boxAt(at));
    const corners = CORNERS.map((corner) => page.styleOf(at, `border-${corner}-radius`));
    if (corners.some((corner) => corner.includes('%'))) return [];
    const round = Math.max(
      ...corners.flatMap((corner) => corner.split(' ').map(Number.parseFloat)),
    );
    const order = layout.paintOrders?.[page.atOf(root) ?? -1] ?? 0;
    return [{ root, order, boxes: withoutCorners(box, round) }];
  });
}

/** Something round lets through what is behind its corners. These boxes fit in a circle. */
function withoutCorners({ x, y, width, height }: Box, radius: number): Box[] {
  const round = Math.min(radius, width / 2, height / 2);
  if (round === 0) return [{ x, y, width, height }];
  return [0, 0.25, 0.5, 0.75, 1].map((part) => {
    const across = round * (1 - Math.cos((part * Math.PI) / 2));
    const down = round * (1 - Math.sin((part * Math.PI) / 2));
    return { x: x + across, y: y + down, width: width - 2 * across, height: height - 2 * down };
  });
}
