import { checkFormat, MatchaError, sameSite } from '@matcha/protocol';
import { z } from 'zod';
import {
  type AddressForm,
  fillIn,
  formOf,
  likeness,
  namesIn,
  realNames,
  valuesIn,
} from './address.ts';
import { type Move, move } from './moves.ts';
import { type WayName, wayNames } from './page.ts';

export const blankName = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, 'Name a blank with small letters, numbers and _, like price.');

const form = z.string().regex(/^\/(?![/\\])/, 'Must start with a single "/".');

const spot = z.strictObject({
  way: z.enum(wayNames as [WayName, ...WayName[]]),
  place: z.string(),
  read: z.enum(['link', 'state', 'filled']).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  open: z.literal(true).optional(),
  commas: z.literal(true).optional(),
  of: z.number().int().optional(),
});

const blank = z.strictObject({
  /** Ways to find it. They vote. */
  spots: z.array(spot).min(1),
  /** On how many pages it was shown. */
  lessons: z.number().int().min(1),
  /** The day it was last taught, or found again. */
  on: z.iso.date(),
  /** It repeats: what one row of its list looks like. */
  rows: z.array(z.string()).optional(),
  /** Ways to change it. */
  moves: z.array(move).optional(),
});
export type Blank = z.output<typeof blank>;

/** Something that was true on a real page. It finds the blanks again after a new design. */
const example = z.strictObject({
  address: form,
  values: z.record(blankName, z.array(z.string()).min(1)),
});
export type Example = z.output<typeof example>;

const kind = z.strictObject({
  address: form,
  blanks: z.record(blankName, blank),
  /** The site sends this page finished, so it can be read without drawing it. */
  finished: z.boolean().default(false),
  /**
   * Where the page itself gets its data. That says the same, and sooner. Data is read as if it
   * were a page, so it has blanks of its own.
   */
  data: z
    .strictObject({
      host: z.string().optional(),
      address: form,
      blanks: z.record(blankName, blank),
    })
    .optional(),
  examples: z.array(example).default([]),
});
/** All pages that are built alike, like every issue on GitHub. */
export type PageKind = z.output<typeof kind>;

export const siteMapSchema = z
  .strictObject({
    version: z.literal(1),
    site: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/, 'Just the host, like www.example.com'),
    pages: z.array(kind),
  })
  // A map must not be able to send anyone to another site.
  .refine(
    ({ site, pages }) => pages.every(({ data }) => !data?.host || sameSite(data.host, site)),
    {
      error: 'Data must come from the same site.',
    },
  );
/** All that is known about the pages of one host. Data only, and never code. */
export type SiteMap = z.output<typeof siteMapSchema>;

export const newMap = (site: string): SiteMap => ({ version: 1, site, pages: [] });

export function parseMap(text: string, source: string): SiteMap {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new MatchaError('INTERNAL', `${source} is broken. ${(error as Error).message}`);
  }
  checkFormat((data as SiteMap | null)?.version, 1, source);
  const result = siteMapSchema.safeParse(data);
  if (result.success) return result.data;
  throw new MatchaError('INTERNAL', `${source} is broken.\n${z.prettifyError(result.error)}`);
}

/** Two maps of one site. What the first one knows wins. */
export function join(first: SiteMap, second: SiteMap): SiteMap {
  const pages = first.pages.map((page) => {
    const other = second.pages.find(({ address }) => address === page.address);
    if (!other) return page;
    const examples = page.examples.length > 0 ? page.examples : other.examples;
    const isNew = Object.keys(page.blanks).some((name) => !Object.hasOwn(other.blanks, name));
    const finished = page.finished && (other.finished || isNew);
    return { ...page, finished, blanks: { ...other.blanks, ...page.blanks }, examples };
  });
  const known = new Set(pages.map(({ address }) => address));
  return { ...first, pages: [...pages, ...second.pages.filter((one) => !known.has(one.address))] };
}

export function withPage(map: SiteMap, page: PageKind, old = page.address): SiteMap {
  const others = map.pages.filter(({ address }) => address !== page.address && address !== old);
  const isEmpty = Object.keys(page.blanks).length === 0 && !page.address.includes('{');
  return { ...map, pages: isEmpty ? others : [page, ...others] };
}

/** Forgets a blank, for when it was taught wrong. */
export function withoutBlank(kind: PageKind, name: string): PageKind {
  const without = <T>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).filter(([one]) => one !== name));
  const { data, ...rest } = kind;
  return {
    ...rest,
    blanks: without(kind.blanks),
    ...(data && { data: { ...data, blanks: without(data.blanks) } }),
    examples: kind.examples.map((one) => ({ ...one, values: without(one.values) })),
  };
}

/** The kind that a page belongs to, by its address. The most exact one wins. */
export function kindAt(map: SiteMap, address: string): PageKind | undefined {
  const blanksIn = ({ address: form }: PageKind) => form.match(/\{/g)?.length ?? 0;
  return map.pages
    .filter((page) => valuesIn(page.address, address))
    .toSorted((a, b) => blanksIn(a) - blanksIn(b))[0];
}

export interface Visit {
  /** Where to go: a path on the site. */
  address: string;
  /** What this page should be, or could be. Best first. */
  kinds: PageKind[];
  /** Blanks that the address answers. */
  values: Record<string, string>;
  /** Blanks to change on the page. */
  changes: Record<string, string>;
}

/**
 * Works out which page to open. Values that fit in the address go there: `words=tea` leads to a
 * search page. The others are things to change on the page itself.
 */
export function visitFor(
  map: SiteMap,
  address: string,
  given: Record<string, string>,
  wanted: string[],
): Visit {
  const { pathname, search, hash } = new URL(address);
  const isBare = pathname === '/' && !search && !hash;
  const here = kindAt(map, address);
  const knows = (page: PageKind, name: string) =>
    Object.hasOwn(page.blanks, name) || namesIn(page.address).includes(name);
  const asked = [...wanted, ...Object.keys(given)];
  const count = (page: PageKind) => asked.filter((name) => knows(page, name)).length;

  const fits = isBare
    ? map.pages
        .filter((page) => fillIn(page.address, given) !== undefined && count(page) > 0)
        .toSorted(
          (a, b) => count(b) - count(a) || namesIn(b.address).length - namesIn(a.address).length,
        )
    : [];
  const kind = fits[0] ?? here;
  if (!kind) {
    const near = map.pages
      .map((page) => ({ page, like: likeness(page.address, address) }))
      .filter(({ page, like }) => like !== undefined && count(page) > 0)
      .toSorted((a, b) => (b.like ?? 0) - (a.like ?? 0))
      .map(({ page }) => page);
    return { address: pathname + search + hash, kinds: near, values: {}, changes: given };
  }
  const inAddress = namesIn(kind.address);
  const values = {
    ...(valuesIn(kind.address, address) ?? {}),
    ...Object.fromEntries(Object.entries(given).filter(([name]) => inAddress.includes(name))),
  };
  const isMoved = inAddress.some((name) => Object.hasOwn(given, name));
  // The address as it was given may hold more than its form does.
  const target = isMoved ? fillIn(kind.address, values) : undefined;
  return {
    address: target ?? pathname + search + hash,
    kinds: [kind],
    values,
    changes: Object.fromEntries(
      Object.entries(given).filter(([name]) => !inAddress.includes(name)),
    ),
  };
}

/** The kind that a lesson is about: one that is known, or a new one. */
export function kindFor(
  map: SiteMap | undefined,
  address: string,
  values: Record<string, string>,
): { kind: PageKind; old?: AddressForm } {
  const form = formOf(address, values);
  const known = map && kindAt(map, address);
  if (!known) return { kind: { address: form, finished: false, blanks: {}, examples: [] } };
  // A number that nobody had named gets its name now.
  const isBetter = realNames(namesIn(form)).length > realNames(namesIn(known.address)).length;
  return isBetter ? { kind: { ...known, address: form }, old: known.address } : { kind: known };
}

/** The pages you can reach with what a page shows: its blanks fill the address of another. */
export function leadsTo(map: SiteMap, page: PageKind): AddressForm[] {
  const has = new Set(realNames([...Object.keys(page.blanks), ...namesIn(page.address)]));
  return map.pages
    .map(({ address }) => address)
    .filter((address) => {
      const names = namesIn(address);
      return address !== page.address && names.length > 0 && names.every((name) => has.has(name));
    });
}

/** What a blank can be changed to, as far as anyone has seen. */
export const settable = (moves: Move[] = []): 'any' | string[] =>
  moves.some(({ to }) => to === undefined) ? 'any' : [...new Set(moves.map(({ to }) => to ?? ''))];
