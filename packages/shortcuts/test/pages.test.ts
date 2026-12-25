import { describe, expect, it, vi } from 'vitest';
import { type Fetched, MOST_PAGES, parseSheet, readPages } from '../src/index.ts';

const origin = 'https://shop.example.com';
const readerOf = (read: object) => {
  const ways = [{ via: 'request', get: '/list', read }];
  const shortcuts = { list: { about: 'List', kind: 'read', ways } };
  const sheet = parseSheet(JSON.stringify({ version: 1, site: 'shop.example.com', shortcuts }));
  const [way] = sheet.shortcuts.list?.ways ?? [];
  if (!way) throw new Error('no way');
  return (limit: number, getPage: (address?: string) => Promise<Fetched>) =>
    readPages(sheet, way.read, limit, getPage);
};
const names = { name: '.' };
const follows = readerOf({ from: 'html', rows: 'li', next: 'a@href', fields: names });
const ignores = readerOf({ from: 'html', rows: 'li', fields: names });

/** A site where page 1 is at /list, and the last one has no link. */
const site = (last: number, linkOf = (n: number) => `/list?page=${n}`) =>
  vi.fn(async (address = `${origin}/list`): Promise<Fetched> => {
    const n = Number(new URL(address).searchParams.get('page') ?? 1);
    const link = n < last ? `<p class="next"><a href="${linkOf(n + 1)}">Next</a></p>` : '';
    return { status: 200, url: address, body: `<li>${n}a</li><li>${n}b</li>${link}` };
  });
const found = (result: Awaited<ReturnType<typeof readPages>>) =>
  result.ok && { ...result, rows: result.rows.map(({ name }) => name).join(' ') };

describe('reading page after page', () => {
  it('stops at the last page, or as soon as there are enough rows', async () => {
    expect(found(await follows(50, site(3)))).toEqual({
      ok: true,
      rows: '1a 1b 2a 2b 3a 3b',
      more: false,
      notices: [],
    });
    for (const [limit, rows] of [
      [3, '1a 1b 2a'],
      [4, '1a 1b 2a 2b'],
    ] as const) {
      const getPage = site(3);
      expect(found(await follows(limit, getPage))).toMatchObject({ rows, more: true, notices: [] });
      expect(getPage).toHaveBeenCalledTimes(2);
    }
  });

  it('follows an address inside data', async () => {
    const read = readerOf({ from: 'json', rows: 'items', next: 'links.next', fields: names });
    const result = await read(50, async (address) => ({
      status: 200,
      url: address ?? `${origin}/list`,
      body: JSON.stringify(
        address ? { items: ['b'], links: { next: null } } : { items: ['a'], links: { next: '/2' } },
      ),
    }));
    expect(found(result)).toMatchObject({ rows: 'a b', more: false, notices: [] });
  });

  it('says so when the sheet does not follow the next page', async () => {
    const result = found(await ignores(50, site(2)));
    expect(result).toMatchObject({ rows: '1a 1b', more: false });
    expect(result).toHaveProperty('notices.0', expect.stringMatching(/Set "next" in its sheet/));
    expect(found(await ignores(50, site(1)))).toMatchObject({ notices: [] });
  });

  it('says so when only the first page has the link it knows', async () => {
    const result = await follows(50, async (address) => ({
      status: 200,
      url: address ?? `${origin}/list`,
      body: address ? '<li>b</li><link rel="next" href="/3">' : '<li>a</li><a href="/2">Next</a>',
    }));
    expect(found(result)).toMatchObject({
      rows: 'a b',
      notices: [expect.stringMatching(/next page/)],
    });
  });

  it('says so when "next" in the sheet finds nothing, but the page does link on', async () => {
    const wrong = readerOf({ from: 'html', rows: 'li', next: 'a.old@href', fields: names });
    const page = (link: string) => async () => ({
      status: 200,
      url: `${origin}/list`,
      body: `<li>a</li>${link}`,
    });
    expect(found(await wrong(50, page('<a rel="next" href="/2">Next</a>')))).toMatchObject({
      notices: [expect.stringMatching(/next page/)],
    });
    for (const last of ['<a rel="next">Next</a>', '<p class="next"><a href="#">Next picture</a>']) {
      expect(found(await wrong(50, page(last)))).toMatchObject({ rows: 'a', notices: [] });
    }
  });

  it('keeps the rows it has when a later page breaks, and says so', async () => {
    const good = site(3);
    const result = await follows(50, async (address) => {
      if (address?.endsWith('=3')) throw new Error('It timed out.');
      return good(address);
    });
    expect(found(result)).toMatchObject({
      rows: '1a 1b 2a 2b',
      more: false,
      notices: ['Page 3 did not work, so the rest is missing. It timed out.'],
    });
  });

  it('never goes to another site, in circles, or on for ever', async () => {
    for (const link of ['https://evil.test/list?page=2', 'http://shop.example.com/list?page=2']) {
      const getPage = site(3, () => link);
      expect(found(await follows(50, getPage))).toMatchObject({
        rows: '1a 1b',
        notices: [expect.stringMatching(/another site/)],
      });
      expect(getPage).toHaveBeenCalledTimes(1);
    }
    const circle = site(9, () => '/list');
    expect(found(await follows(50, circle))).toMatchObject({ rows: '1a 1b', notices: [] });
    const long = site(99);
    expect(found(await follows(500, long))).toMatchObject({
      notices: [expect.stringMatching(/more pages/)],
    });
    expect(long).toHaveBeenCalledTimes(MOST_PAGES);
  });
});
