import { parseAddress, type Row, sameSite } from '@matcha/protocol';
import { type HTMLElement, parse } from 'node-html-parser';
import type { Read, Sheet } from './sheet.ts';

/** What came back from the site, before anyone trusts it. */
export interface Fetched {
  status: number;
  /** Where we ended up, after any redirects. */
  url: string;
  body: string;
}

export type WayResult =
  | {
      ok: true;
      rows: Row[];
      /** The full address of the next page. */
      next?: string | undefined;
      /** There seems to be a next page, but the sheet doesn't say how to get there. */
      unread?: boolean;
    }
  | { ok: false; reason: 'signed_out' | 'broken' | 'not_found'; problem: string };

const broken = (problem: string): WayResult => ({ ok: false, reason: 'broken', problem });

/** Decides if a way really worked, and turns the answer into rows. "200 OK" proves nothing. */
export function readResult(sheet: Sheet, read: Read, fetched: Fetched): WayResult {
  const host = parseAddress(fetched.url)?.host ?? '';
  if (sheet.signed_out && fetched.url.includes(sheet.signed_out.url_includes)) {
    return { ok: false, reason: 'signed_out', problem: `${sheet.site} wants you to sign in.` };
  }
  if (!sameSite(host, sheet.site)) return broken(`Ended up on another site: ${host}`);
  if (fetched.status === 401) {
    return { ok: false, reason: 'signed_out', problem: `${sheet.site} answered 401.` };
  }
  if (fetched.status >= 400) {
    return broken(`The site answered ${fetched.status} for ${fetched.url}`);
  }
  return read.from === 'json' ? fromJson(read, fetched) : fromHtml(read, fetched);
}

function fromJson(read: Extract<Read, { from: 'json' }>, { body, url }: Fetched): WayResult {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return broken('Expected data, got something else.');
  }
  const list = at(data, read.rows);
  if (!Array.isArray(list)) return broken(`No list at "${read.rows}".`);
  const next = read.next && at(data, read.next);
  return checked(
    list.map((item) => mapFields(read.fields, (path) => toCell(at(item, path)))),
    true,
    { next: typeof next === 'string' ? URL.parse(next, url)?.href : undefined },
  );
}

function fromHtml(read: Extract<Read, { from: 'html' }>, { body, url }: Fetched): WayResult {
  const page = parse(body);
  const rows = page
    .querySelectorAll(read.rows)
    .map((row) => mapFields(read.fields, (spec) => pick(row, spec, url)));
  const next = read.next && (pick(page, read.next, url) ?? undefined);
  // Only the first of these is sure. The others may be a "next picture" button.
  const linksOn = ['[rel~="next"][href]', ...(read.next ? [] : ['.next a[href]', 'a.next[href]'])];
  return checked(rows, read.empty !== undefined && page.querySelector(read.empty) !== null, {
    next,
    unread: !next && page.querySelector(linksOn.join(', ')) !== null,
  });
}

function checked(
  rows: Row[],
  emptyIsFine: boolean,
  more: { next?: string | undefined; unread?: boolean },
): WayResult {
  const good: WayResult = { ok: true, rows, ...more };
  const [first] = rows;
  if (!first) return emptyIsFine ? good : broken('No results, and nothing that says "none".');
  const dead = Object.keys(first).filter((field) => rows.every((row) => row[field] === null));
  return dead.length > 0 ? broken(`Never found: ${dead.join(', ')}.`) : good;
}

const mapFields = (fields: Record<string, string>, get: (spec: string) => Row[string]): Row =>
  Object.fromEntries(Object.entries(fields).map(([field, spec]) => [field, get(spec)]));

/** Follows a dotted path. "." means the thing itself. */
function at(value: unknown, path: string): unknown {
  if (path === '.') return value;
  return path.split('.').reduce<unknown>((current, key) => {
    if (typeof current !== 'object' || current === null) return undefined;
    return Object.hasOwn(current, key) ? (current as Record<string, unknown>)[key] : undefined;
  }, value);
}

function toCell(value: unknown): Row[string] {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return JSON.stringify(value);
}

/** "selector", "selector@attribute", or "@attribute" for the row itself. */
function pick(row: HTMLElement, spec: string, base: string): string | null {
  const [, selector = '', attribute] = /^(.*?)(?:@([\w-]+))?$/.exec(spec) ?? [];
  const element = selector === '' || selector === '.' ? row : row.querySelector(selector);
  if (!element) return null;
  if (!attribute) return element.text.replaceAll(/\s+/g, ' ').trim();
  const value = element.getAttribute(attribute) ?? null;
  const isLink = attribute === 'href' || attribute === 'src';
  return value !== null && isLink && URL.canParse(value, base) ? new URL(value, base).href : value;
}
