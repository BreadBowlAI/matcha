/** One element of a page, as plain data. A page is a list of these, in reading order. */
export interface Piece {
  /** What it is called in the page's code, like "a.title". Parts that look random are left out. */
  name: string;
  /** Where the element around it is in the list. -1 for none. */
  in: number;
  /** Which one it is of its kind, in the element around it. Starts at 1. */
  nth: number;
  /** All it says, when that is short. */
  text?: string;
  /** For a field: what is filled in. For a list or a group of choices: the one that is picked. */
  filled?: string;
  /** The words just before it. */
  before?: string;
  /** Where it leads. */
  link?: string;
  /** For something that can be switched. */
  state?: 'on' | 'off';
  /** It is one of a group of choices, like round buttons, or a part of one. */
  choice?: true;
}

export type Read = 'text' | 'link' | 'state' | 'filled';

const tagOf = (name: string) => /^[\w-]+/.exec(name)?.[0] ?? name;

/**
 * Ways to say where something is, from exact to loose. Each one survives a different kind of
 * change, so a blank keeps all that work, and they vote.
 */
const ways = {
  /** Everything it is inside of. */
  path: (page: Page, at: number, top: number) => page.names(at, 6, top),
  near: (page: Page, at: number, top: number) => page.names(at, 3, top),
  close: (page: Page, at: number, top: number) => page.names(at, 2, top),
  own: (page: Page, at: number, top: number) => page.names(at, 1, top),
  /** For a badge that is named after what it says, like "badge badge-open". */
  inside: (page: Page, at: number, top: number) =>
    at === top ? undefined : [page.tag(at), page.names(page.around(at), 2, top)].join(' < '),
  /** Only kinds and order. For pages with random names. */
  shape: (page: Page, at: number, top: number) => page.shape(at, top),
  order: (page: Page, at: number, top: number) =>
    at === top ? undefined : `${page.names(at, 2, top)} #${page.pieces[at]?.nth}`,
  /** The words before it: 'td after "Capital"'. Survives a new design. */
  said: (page: Page, at: number, top: number) => page.after(at, page.names(at, 2, top)),
  label: (page: Page, at: number) => page.after(at, page.tag(at)),
};
export type WayName = keyof typeof ways;
export const wayNames = Object.keys(ways) as WayName[];

/** A page to find things in. */
export class Page {
  readonly pieces: Piece[];
  readonly address: string;
  readonly #ends: number[];
  readonly #index = new Map<WayName, Map<string, number[]>>();

  constructor(address: string, pieces: Piece[]) {
    this.address = address;
    this.pieces = pieces;
    this.#ends = pieces.map((_, at) => at + 1);
    for (let at = pieces.length - 1; at >= 0; at--) {
      const around = this.around(at);
      if (around >= 0) {
        this.#ends[around] = Math.max(this.#ends[around] ?? 0, this.#ends[at] ?? 0);
      }
    }
  }

  around = (at: number) => this.pieces[at]?.in ?? -1;
  tag = (at: number) => tagOf(this.pieces[at]?.name ?? '');
  /** Everything inside of it comes right after it, up to here. */
  end = (at: number) => this.#ends[at] ?? at;

  /** From the inside out, up to `top`: the row it is in, or -1 for the whole page. */
  chain(at: number, most: number, top = -1): number[] {
    const found: number[] = [];
    for (let up = at; up > top && found.length < most; up = this.around(up)) found.push(up);
    return found;
  }

  names(at: number, most: number, top: number): string {
    const names = this.chain(at, most, top).map((up) => this.pieces[up]?.name);
    return names.length > 0 ? names.join(' < ') : 'row';
  }

  shape(at: number, top: number): string {
    const chain = this.chain(at, 8, top);
    // An id is a safe place to start counting from.
    const from = chain.findIndex((up) => this.pieces[up]?.name.includes('#'));
    const names = (from < 0 ? chain : chain.slice(0, from + 1)).map((up, index) =>
      index === from ? this.pieces[up]?.name : `${this.tag(up)} ${this.pieces[up]?.nth}`,
    );
    return names.length > 0 ? names.join(' < ') : 'row';
  }

  after(at: number, name: string): string | undefined {
    const before = this.pieces[at]?.before;
    return before && `${name} after "${before}"`;
  }

  place = (way: WayName, at: number, top = -1): string | undefined => ways[way](this, at, top);

  /** Everything at a place: on the whole page, or in one row of a list. */
  at(way: WayName, place: string, row?: number): number[] {
    if (row !== undefined) {
      const inside = Array.from({ length: this.end(row) - row }, (_, index) => row + index);
      return inside.filter((at) => this.place(way, at, row) === place);
    }
    let index = this.#index.get(way);
    if (!index) {
      index = new Map();
      for (const at of this.pieces.keys()) {
        const here = this.place(way, at);
        if (here === undefined) continue;
        const others = index.get(here);
        if (others) others.push(at);
        else index.set(here, [at]);
      }
      this.#index.set(way, index);
    }
    return index.get(place) ?? [];
  }
}

const MOST_PIECES = 50_000;

/**
 * Data, read as if it were a page: every value is a piece, named after its key. So whatever finds
 * a blank on a page finds it in the site's own data too.
 */
export function dataPage(address: string, data: unknown): Page {
  const pieces: Piece[] = [];
  let before: string | undefined;
  const add = (value: unknown, name: string, around: number, nth: number): void => {
    if (pieces.length >= MOST_PIECES) return;
    const at = pieces.length;
    const piece: Piece = { name: name.replaceAll(/[^\w-]+/g, '-') || '-', in: around, nth };
    pieces.push(piece);
    if (before) piece.before = before;
    if (typeof value === 'object' && value !== null) {
      const items = Array.isArray(value)
        ? value.map((item) => ['item', item] as const)
        : Object.entries(value);
      for (const [index, [key, item]] of items.entries()) {
        add(item, key, at, Array.isArray(value) ? index + 1 : 1);
      }
      return;
    }
    if (value === null || value === undefined) return;
    // Search results often come with the words you looked for marked in bold.
    const text = String(value)
      .replaceAll(/<\/?[a-z][^<>]*>/gi, '')
      .replaceAll(/\s+/g, ' ')
      .trim();
    if (!text || text.length > 300) return;
    piece.text = text;
    before = text.slice(-60);
    if (/^(https?:\/)?\//.test(text) && URL.canParse(text, address)) {
      piece.link = new URL(text, address).href;
    }
  };
  add(data, 'data', -1, 1);
  return new Page(address, pieces);
}
