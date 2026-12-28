import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Runner } from '@matcha/core';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openOrdinary } from '../src/ordinary.ts';
import { testHost } from './setup.ts';

const XVFB = '/usr/bin/Xvfb';
const isMac = process.platform === 'darwin';

interface Seen {
  path: string;
  cookies: string[];
  driven: boolean;
  headless: boolean;
}

/** A site that knows who is signed in, and what kind of browser they came with. */
async function startSite() {
  const seen: Seen[] = [];
  const site = createServer((request, response) => {
    const url = new URL(request.url ?? '', 'http://x');
    const cookies = (request.headers.cookie ?? '').split('; ').filter(Boolean).sort();
    if (url.pathname === '/seen') {
      const told = Object.fromEntries(url.searchParams);
      const [driven, headless] = [told.driven === 'true', told.headless === 'true'];
      seen.push({ path: told.path ?? '', cookies, driven, headless });
      return response.end();
    }
    // One until the browser closes, and one that stays.
    const name = url.searchParams.get('as');
    if (name) response.setHeader('set-cookie', [`${name}=1`, `${name}-long=1; max-age=9999`]);
    response.setHeader('content-type', 'text/html');
    const title = url.pathname === '/check' ? 'Just a moment...' : 'Shop';
    response.end(`<title>${title}</title><h1>Hello</h1><script>
      fetch('/seen?' + new URLSearchParams({
        path: location.pathname,
        driven: navigator.webdriver,
        headless: navigator.userAgent.includes('Headless'),
      }))</script>`);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const next = (path: string) =>
    expect.poll(() => seen.findLast((one) => one.path === path), { timeout: 15_000 });
  return { origin, seen, next, stop: () => site.close() };
}

describe.skipIf(!isMac && !existsSync(XVFB))('a browser with a window', { timeout: 90_000 }, () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  let screen: ReturnType<typeof spawn> | undefined;
  const before = process.env.DISPLAY;

  beforeAll(async () => {
    site = await startSite();
    if (isMac) return;
    const args = ['-displayfd', '3', '-screen', '0', '1300x900x24'];
    screen = spawn(XVFB, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    const [name] = await once(screen.stdio[3] as NodeJS.ReadableStream, 'data');
    process.env.DISPLAY = `:${String(name).trim()}`;
  });
  afterAll(() => {
    site.stop();
    screen?.kill();
    if (before === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = before;
  });

  const open = async (host: Awaited<ReturnType<typeof testHost>>, window?: boolean) =>
    host.start({
      environment: { tenant: 'local', id: 'shop', settings: {} },
      secrets: async () => [],
      toHide: async () => [],
      manifests: async () => [],
      keep: async () => {},
      window,
    });
  const addresses = async (runner: Runner) => (await runner.tabs()).map(({ url }) => url);

  it('keeps its tabs and logins, and stays that way', async () => {
    const host = await testHost(true);
    const plain = await open(host);
    await plain.open(`${site.origin}/plain?as=sam`);
    await site.next('/plain').toMatchObject({ headless: true });
    await plain.stop();

    const seen = await open(host, true);
    expect(await addresses(seen)).toEqual([`${site.origin}/plain?as=sam`]);
    await seen.open(`${site.origin}/seen-one`);
    await site
      .next('/seen-one')
      .toMatchObject({ headless: false, driven: true, cookies: ['sam-long=1', 'sam=1'] });
    await seen.stop();

    const again = await open(host);
    await again.open(`${site.origin}/again`);
    await site.next('/again').toMatchObject({ headless: false });
    await again.stop();
  });

  it('has no tab that nobody asked for', async () => {
    const launch = vi.spyOn(chromium, 'launchPersistentContext');
    const runner = await open(await testHost(true), true);
    const context = await launch.mock.results.at(-1)?.value;
    launch.mockRestore();
    const count = () => expect.poll(() => context.pages().length);
    const { tab: one } = await runner.open(`${site.origin}/one`);
    await count().toBe(1);
    const { tab: two } = await runner.open(`${site.origin}/two`);
    await count().toBe(2);
    // The browser would end with its last tab.
    await Promise.all([runner.close(one), runner.close(two)]);
    await count().toBe(1);
    await expect(runner.open('http://127.0.0.1:1/nothing')).rejects.toBeDefined();
    await count().toBe(1);
    await runner.open(`${site.origin}/three`);
    await count().toBe(1);
    await runner.stop();
  });

  it('opens one tab for a person, however often they ask', async () => {
    const host = await testHost(true);
    let runner = await open(host);
    await runner.open(`${site.origin}/before`);
    const { tab } = await runner.open(`${site.origin}/asked`);
    await site.next('/asked').toMatchObject({ driven: true });
    for (let time = 0; time < 3; time++) {
      const from = site.seen.length;
      const lent = await host.lend?.(runner, tab);
      await expect.poll(() => site.seen.length, { timeout: 15_000 }).toBeGreaterThan(from);
      // What comes back from the time before would come now.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(site.seen.slice(from).map(({ path }) => path)).toEqual(['/asked']);
      await lent?.close();
      runner = await open(host);
      // Nobody has to ask for it. They look at an empty window otherwise.
      await site.next('/asked').toMatchObject({ driven: true });
      expect((await runner.look(tab)).url).toBe(`${site.origin}/asked`);
    }
    await runner.stop();
  });

  it('is what a check for robots needs first, and then a person', async () => {
    const host = await testHost(true);
    const plain = await open(host);
    const { notices } = await plain.open(`${site.origin}/check`);
    expect(notices.join()).toMatch(/matcha window --env shop$/);
    await plain.stop();
    const seen = await open(host, true);
    const after = await seen.open(`${site.origin}/check`);
    expect(after.notices.join()).toMatch(/matcha ask help .* --tab t\d --env shop$/);
    await seen.stop();
  });

  it('can be an ordinary one for a person, with the same logins both ways', async () => {
    const host = await testHost(true);
    const mine = await open(host);
    await mine.open(`${site.origin}/other`);
    const { tab } = await mine.open(`${site.origin}/mine?as=agent`);
    await site.next('/mine').toMatchObject({ driven: true });
    await mine.go(tab, `${site.origin}/theirs?as=person`);
    await site.next('/theirs').toMatchObject({ driven: true });

    const lent = await host.lend?.(mine, tab);
    // Nobody drives this one, and it says so.
    await site.next('/theirs').toMatchObject({
      ...{ driven: false, headless: false },
      cookies: ['agent-long=1', 'agent=1', 'person-long=1', 'person=1'],
    });
    await lent?.close();
    await lent?.closed;

    const back = await open(host);
    expect(await addresses(back)).toHaveLength(2);
    await back.open(`${site.origin}/back`);
    await site.next('/back').toMatchObject({
      ...{ driven: true, headless: false },
      cookies: ['agent-long=1', 'agent=1', 'person-long=1', 'person=1'],
    });
    await back.stop();
  });
});

it('says so when an ordinary one does not open', async () => {
  const nothing = { args: ['-e', '0'], env: process.env };
  await expect(openOrdinary(process.execPath, nothing)).rejects.toThrow('did not open');
  await expect(openOrdinary('/no/such/browser', nothing)).rejects.toThrow('did not open');
});
