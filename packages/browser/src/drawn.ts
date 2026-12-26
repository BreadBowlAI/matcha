import type { CDPSession } from 'playwright-core';
import type { Box } from './png.ts';

declare const anyLine: CDPSession;
/** What Chromium draws: like a picture of the window, but as data. */
export type Seen = Awaited<ReturnType<typeof anyLine.send<'DOMSnapshot.captureSnapshot'>>>;
type Inner = Seen['documents'][number];

/** What has to be known of a thing to tell if someone can see it, and where. */
const STYLES = [
  ...['display', 'position', 'visibility', 'opacity', 'overflow-x', 'overflow-y', 'z-index'],
  ...['background-image', 'background-color', 'content', 'border-image-source'],
  ...['transform', 'rotate', 'scale', 'zoom', 'filter', 'clip-path', 'mask-image'],
  ...['mix-blend-mode', 'border-top-left-radius', 'border-top-right-radius'],
  ...['border-bottom-left-radius', 'border-bottom-right-radius'],
  ...['border-left-width', 'border-top-width', 'padding-left', 'padding-top'],
];

/** Also what no script can see, like closed shadow roots. Styles take longer, so only when needed. */
export const lookAt = (line: CDPSession, hasStyles: boolean, timeout: number): Promise<Seen> =>
  line.send(
    'DOMSnapshot.captureSnapshot',
    { computedStyles: hasStyles ? STYLES : [], includePaintOrder: hasStyles },
    { timeout },
  );

/** What cuts off that which sticks out of it. A word in a text does not. */
const CUTS = /^(?:inline-)?(?:block|flex|grid|flow-root)$|^list-item$/;

/**
 * One page in there, and each page inside it is another one. `node` counts all that is in the page, and
 * `at` only what is drawn. Boxes count from where the page starts.
 */
export class Drawn {
  readonly inner: Inner;
  readonly #strings: string[];
  readonly #layoutOf: Map<number, number>;

  constructor({ documents, strings }: Seen, index: number) {
    this.inner = documents[index] as Inner;
    this.#strings = strings;
    this.#layoutOf = new Map(this.inner.layout.nodeIndex.map((node, at) => [node, at]));
  }

  readonly say = (at = -1): string => this.#strings[at] ?? '';

  /** Nothing when it is not drawn. */
  atOf(node: number): number | undefined {
    return this.#layoutOf.get(node);
  }

  nameOf(node: number): string {
    return this.say(this.inner.nodes.nodeName?.[node]);
  }

  /** The page itself, and nothing that is in it. */
  isPage(node: number): boolean {
    return /^(?:HTML|BODY|#document)$/.test(this.nameOf(node));
  }

  styleOf(at: number | undefined, style: string): string {
    return this.say(this.inner.layout.styles[at ?? -1]?.[STYLES.indexOf(style)]);
  }

  boxAt(at: number): Box {
    return boxOf(this.inner.layout.bounds[at]);
  }

  attributeOf(node: number, name: string): string | undefined {
    const all = this.inner.nodes.attributes?.[node] ?? [];
    const at = all.findIndex((one, index) => index % 2 === 0 && this.say(one) === name);
    return at < 0 ? undefined : this.say(all[at + 1]);
  }

  /** The node itself, and all that it is in. */
  chainOf(node: number): number[] {
    const chain: number[] = [];
    const { parentIndex } = this.inner.nodes;
    for (let at = node; at >= 0; at = parentIndex?.[at] ?? -1) chain.push(at);
    return chain;
  }

  isBlock(at: number): boolean {
    return CUTS.test(this.styleOf(at, 'display'));
  }

  /** Does it cut off what sticks out of it? */
  cuts(at: number): boolean {
    const ways = [this.styleOf(at, 'overflow-x'), this.styleOf(at, 'overflow-y')];
    return this.isBlock(at) && ways.some((way) => way !== 'visible');
  }

  isSeen(node: number): boolean {
    return (
      this.styleOf(this.atOf(node), 'visibility') === 'visible' &&
      this.chainOf(node).every((one) => this.styleOf(this.atOf(one), 'opacity') !== '0')
    );
  }

  /** It can be somewhere else than usual, but it is not turned, bigger or smaller. */
  isUpright(at: number): boolean {
    return (
      /^(?:none$|matrix\(1, 0, 0, 1, )/.test(this.styleOf(at, 'transform')) &&
      ['rotate', 'scale'].every((style) => this.styleOf(at, style) === 'none')
    );
  }
}

export const boxOf = ([x = 0, y = 0, width = 0, height = 0]: number[] = []): Box => ({
  ...{ x, y, width, height },
});

const endOf = ({ x, y, width, height }: Box) => ({ right: x + width, bottom: y + height });

/** What is in both. */
export function common(one: Box, other: Box): Box {
  const [a, b] = [endOf(one), endOf(other)];
  const [x, y] = [Math.max(one.x, other.x), Math.max(one.y, other.y)];
  return {
    ...{ x, y },
    width: Math.max(0, Math.min(a.right, b.right) - x),
    height: Math.max(0, Math.min(a.bottom, b.bottom) - y),
  };
}

/** A box around both. */
export function around(one: Box, other: Box): Box {
  const [a, b] = [endOf(one), endOf(other)];
  const [x, y] = [Math.min(one.x, other.x), Math.min(one.y, other.y)];
  return {
    ...{ x, y },
    width: Math.max(a.right, b.right) - x,
    height: Math.max(a.bottom, b.bottom) - y,
  };
}

/** What is left of a box around a hole in it. */
export function without(box: Box, hole: Box): Box[] {
  const cut = common(box, hole);
  if (cut.width === 0 || cut.height === 0) return [box];
  const [all, inner] = [endOf(box), endOf(cut)];
  return [
    { ...box, height: cut.y - box.y },
    { ...box, y: inner.bottom, height: all.bottom - inner.bottom },
    { ...cut, x: box.x, width: cut.x - box.x },
    { ...cut, x: inner.right, width: all.right - inner.right },
  ].filter(({ width, height }) => width > 0 && height > 0);
}

export const grown = ({ x, y, width, height }: Box, by: number): Box => ({
  ...{ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by },
});

/** All of the window, whatever its size. */
export const EVERYWHERE: Box = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };
