import { originOf, parseAddress, type Row, sameSite } from '@matcha/protocol';
import { type Fetched, readResult, type WayResult } from './read.ts';
import type { Read, Sheet } from './sheet.ts';

/** Enough for long lists, without hammering a site. */
export const MOST_PAGES = 10;

const UNREAD =
  'There is a next page that this shortcut does not read. Set "next" in its sheet: matcha docs sheets';

export type PagesResult =
  | {
      ok: true;
      rows: Row[];
      /** A higher limit would give more. */
      more: boolean;
      /** Rows that a higher limit can't give, and why. */
      notices: string[];
    }
  | Extract<WayResult, { ok: false }>;

/**
 * Reads page after page until there are enough rows, and never leaves some out in silence.
 * When a later page breaks, the rows before it are still good.
 */
export async function readPages(
  sheet: Sheet,
  read: Read,
  limit: number,
  getPage: (address?: string) => Promise<Fetched>,
): Promise<PagesResult> {
  const first = await getPage();
  const result = readResult(sheet, read, first);
  if (!result.ok) return result;

  const { rows } = result;
  const seen = new Set([first.url]);
  let next = result.next;
  let notice = result.unread ? UNREAD : undefined;
  while (next && !notice && rows.length < limit) {
    if (seen.has(next)) {
      next = undefined; // Some sites link the last page to itself.
    } else if (seen.size === MOST_PAGES) {
      notice = `There are more pages. It stops after ${MOST_PAGES}.`;
    } else if (!mayGo(sheet, next)) {
      notice = 'There is a next page, but on another site, so it was not read.';
    } else {
      seen.add(next);
      const page = await getPage(next)
        .then((fetched) => readResult(sheet, read, fetched))
        .catch((error: Error) => ({ ok: false as const, problem: error.message }));
      if (page.ok) {
        rows.push(...page.rows);
        next = page.next;
        if (page.unread) notice = UNREAD;
      } else notice = `Page ${seen.size} did not work, so the rest is missing. ${page.problem}`;
    }
  }
  return {
    ok: true,
    rows: rows.slice(0, limit),
    more: rows.length > limit || (next !== undefined && !notice),
    notices: notice ? [notice] : [],
  };
}

function mayGo(sheet: Sheet, address: string): boolean {
  const [from, to] = [parseAddress(originOf(sheet.site)), parseAddress(address)];
  return to !== undefined && to.protocol === from?.protocol && sameSite(to.host, from.host);
}
