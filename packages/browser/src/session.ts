import { readFile, rename, writeFile } from 'node:fs/promises';
import { checkFormat, sameSite, siteOf } from '@matcha/protocol';
import type { BrowserContext, Page } from 'playwright-core';
import { newPage } from './quiet.ts';

/** Nothing is loaded from the site for this, but its address has to be there. */
const OPEN_MS = 20_000;

type State = Awaited<ReturnType<BrowserContext['storageState']>>;

/** Raise it when an older Matcha would do the wrong thing with a new one. */
const FORMAT = 1;

/** What Matcha remembers next to Chromium's own files. */
export interface Session {
  format: typeof FORMAT;
  /** Only cookies without an end date. Chromium keeps the others itself. */
  cookies: State['cookies'];
  tabs: { id: string; url: string; title?: string; storage?: Record<string, string> }[];
  nextTab: number;
  /** The number for the next hidden secret. An old number never means another one. */
  nextHidden: number;
  /** Every place that was opened in a tab. Chromium has no list of these. */
  origins: string[];
  /** Which login was used where, by site. */
  logins: Record<string, { secret: string; at: string }>;
  /** The tab that a person had in a window of their own. It loads by itself when they are done. */
  front?: string | undefined;
  /** Copied from another environment, and not put in yet. */
  arrived?: State | undefined;
}

export const newSession = (): Session => ({
  format: FORMAT,
  cookies: [],
  tabs: [],
  nextTab: 1,
  nextHidden: 1,
  origins: [],
  logins: {},
});

/** `whose` is for when a newer Matcha wrote it, and this one has to stop. */
export async function readSession(file: string, whose: string): Promise<Session> {
  const text = await readFile(file, 'utf8').catch(() => undefined);
  const saved = text ? (JSON.parse(text) as Session) : undefined;
  checkFormat(saved?.format, FORMAT, whose);
  return { ...newSession(), ...saved };
}

/** Never leaves a half-written file. */
export async function writeSession(file: string, session: Session): Promise<void> {
  await writeFile(`${file}.new`, JSON.stringify(session), { mode: 0o600 });
  await rename(`${file}.new`, file);
}

/**
 * An empty page of our own on a site's origin, so none of the site's code runs next to ours. It can ask
 * nobody else for anything, also not when the site sends it on.
 */
const blankFor = (host: string) => ({
  'content-type': 'text/html',
  'content-security-policy': `default-src 'self' ${host}; img-src data:`,
});

/** With `host`, it can also ask that one. */
export async function openBlank(
  page: Page,
  address: string,
  timeout: number,
  host = '',
): Promise<void> {
  const blank = new URL('/__matcha_blank', address).href;
  // With an icon of its own, or the browser would ask the site for one.
  const body = '<!doctype html><link rel="icon" href="data:,">';
  await page.route(blank, (route) => route.fulfill({ status: 200, headers: blankFor(host), body }));
  await page.goto(blank, { timeout });
  await page.unroute(blank);
}

/** Nobody waits for it: Chromium can forget to answer when a page has just arrived somewhere. */
export const shut = (page: Page): void => void page.close().catch(() => {});

/** What a site's own code gets when it reads its cookie. */
export function unwrapped(cookie: string): string {
  const value = cookie.replace(/^"(.*)"$/s, '$1');
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Some sites keep your login in the tab itself, and Chromium forgets that on restart. */
export const readStorage = (page: Page) =>
  page
    .evaluate(() => (sessionStorage.length > 0 ? { ...sessionStorage } : undefined))
    .catch(() => undefined) as Promise<Record<string, string> | undefined>;

export async function putStorage(page: Page, url: string, storage: Record<string, string>) {
  await openBlank(page, url, OPEN_MS);
  await page.evaluate((all) => Object.assign(sessionStorage, all), storage);
}

/** Does something on the origin of each place, one after the other, in a page nobody sees. */
export async function onEach<T>(
  context: BrowserContext,
  origins: string[],
  work: (page: Page, origin: string) => Promise<T>,
): Promise<Map<string, T>> {
  const done = new Map<string, T>();
  if (origins.length === 0) return done;
  const page = await newPage(context);
  try {
    for (const origin of origins) {
      const result = await openBlank(page, origin, 5000).then(
        () => work(page, origin),
        () => undefined,
      );
      if (result !== undefined) done.set(origin, result);
    }
  } finally {
    await page.close();
  }
  return done;
}

const withoutPort = (host: string) => host.replace(/:\d+$/, '');
const hostOf = (cookie: { domain: string }) => cookie.domain.replace(/^\./, '');

/** Is a host part of one of the sites someone named? Without a port, every port counts. */
export const isPartOf = (host: string, sites: string[] | undefined): boolean =>
  !sites || sites.some((site) => sameSite(site, host) || site === withoutPort(host));

/**
 * The logins and site data of a running browser, as plain data: cookies, localStorage and
 * IndexedDB. Keeps only what belongs to the sites, when any are named.
 */
export async function takeState(
  context: BrowserContext,
  origins: string[],
  sites?: string[],
): Promise<{ state: State; notices: string[] }> {
  const isWanted = (origin: string) => isPartOf(new URL(origin).host, sites);
  // Playwright only reads places this browser has been since it started.
  await onEach(context, origins.filter(isWanted), async () => true);
  const notices: string[] = [];
  const { cookies, origins: places } = await context
    .storageState({ indexedDB: true })
    .catch(async () => {
      notices.push('Some sites keep data in IndexedDB that could not be copied.');
      return context.storageState();
    });
  // Cookies do not care about ports.
  const names = sites?.map(withoutPort);
  const state: State = {
    cookies: cookies.filter((cookie) => isPartOf(hostOf(cookie), names)),
    origins: places.filter(({ origin }) => isWanted(origin)),
  };
  return { state, notices };
}

/** How many rows each database has, as text. */
function rowsIn({ origins }: State): string {
  const all = (origins as Place[]).flatMap(({ origin, indexedDB = [] }) =>
    indexedDB.flatMap(({ name, stores }) =>
      stores.map((store) => [origin, name, store.name, store.records.length].join(' ')),
    ),
  );
  return all.sort().join('\n');
}
type Store = { name: string; records: unknown[] };
/** Playwright gives the databases too, and does not say so in its types. */
type Place = { origin: string; indexedDB?: { name: string; stores: Store[] }[] };

const PUT_TRIES = 3;

/**
 * Puts in what "takeState" took. Playwright closes its page when all rows are written, and not when they are
 * saved. On a busy computer Chromium then throws away a whole database now and then, and nobody hears of it.
 */
export async function putState(context: BrowserContext, state: State): Promise<void> {
  const wanted = rowsIn(state);
  for (let tries = 0; tries < PUT_TRIES; tries++) {
    await context.setStorageState(state);
    if (wanted === '' || rowsIn(await context.storageState({ indexedDB: true })) === wanted) return;
  }
}

/** What each site keeps in this browser, without any of the values. */
export async function countState(
  context: BrowserContext,
  { origins, logins }: Pick<Session, 'origins' | 'logins'>,
) {
  const kept = await onEach(context, origins, (page) =>
    page.evaluate(async () => localStorage.length + (await indexedDB.databases()).length > 0),
  );
  const cookies = await context.cookies();
  const sites = [...new Set(origins.map((origin) => siteOf(new URL(origin).host)))].sort();
  return sites.map((site) => ({
    site,
    cookies: cookies.filter((cookie) => sameSite(withoutPort(site), hostOf(cookie))).length,
    storage: origins.some((origin) => kept.get(origin) && siteOf(new URL(origin).host) === site),
    ...(logins[site] && {
      signed_in_with: logins[site].secret,
      signed_in_at: logins[site].at,
    }),
  }));
}
