import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Runner } from '@matcha/core';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openOrdinary } from '../src/ordinary.ts';
import { OwnChromium } from '../src/own-chromium.ts';
import { inFront } from '../src/quiet.ts';
import { testHost } from './setup.ts';

const XVFB = '/usr/bin/Xvfb';
const isMac = process.platform === 'darwin';

interface Seen {
  path: string;
  cookies: string[];
  driven: boolean;
  headless: boolean;
}

/** Does a screen let someone in who has no key? */
async function letsIn(display: string): Promise<boolean> {
  const line = connect(`/tmp/.X11-unix/X${display.slice(1)}`);
  // "l" is for which byte goes first, then the version, and nothing where a key would be.
  line.write(Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const [answer] = await once(line, 'data');
  line.destroy();
  return answer[0] === 1;
}

/** The windows of any Chromium that someone sees on this Mac, and whose they are. */
async function windowsOnMac(): Promise<string[]> {
  const code = `ObjC.import('CoreGraphics');
    JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0)))
      .filter((one) => /chrom/i.test(one.kCGWindowOwnerName) && one.kCGWindowLayer === 0)
      .map((one) => [one.kCGWindowOwnerPID, one.kCGWindowBounds.Width, one.kCGWindowBounds.Height]))`;
  const run = promisify(execFile);
  const { stdout } = await run('osascript', ['-l', 'JavaScript', '-e', code]);
  const windows: number[][] = JSON.parse(stdout);
  return Promise.all(
    windows.map(async ([program, width, height]) => {
      const whose = await run('ps', ['-ww', '-o', 'etime=,command=', '-p', `${program}`]).catch(
        () => null,
      );
      const [age = ''] = whose?.stdout.trim().split(' ') ?? [];
      const profile = /--user-data-dir=(\S+)/.exec(whose?.stdout ?? '')?.[1];
      return `${program} ${width}x${height} since ${age} ${profile}`;
    }),
  );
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
    // Like a person who signs in, and closes the window when they are done.
    const person = `if (!navigator.webdriver) {
      document.cookie = 'person=1';
      document.cookie = 'person-long=1; max-age=9999';
      setTimeout(close, 1500);
    }`;
    const title = url.pathname === '/check' ? 'Just a moment...' : 'Shop';
    response.end(`<title>${title}</title><h1>Hello</h1><button onclick="this.after('Thanks')">Press</button><script>
      fetch('/seen?' + new URLSearchParams({
        path: location.pathname,
        driven: navigator.webdriver,
        headless: navigator.userAgent.includes('Headless'),
      }));
      ${url.pathname === '/person' ? person : ''}</script>`);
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
    // It stands for the screen of a person.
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

  const open = async (host: Awaited<ReturnType<typeof testHost>>) =>
    host.start({
      environment: { tenant: 'local', id: 'shop', settings: {} },
      secrets: async () => [],
      toHide: async () => [],
      manifests: async () => [],
      keep: async () => {},
    });
  const addresses = async (runner: Runner) => (await runner.tabs()).map(({ url }) => url);

  it('is not on the screen of a person', async () => {
    const launch = vi.spyOn(chromium, 'launchPersistentContext');
    const runner = await open(await testHost(true));
    const { env } = launch.mock.calls.at(-1)?.[1] ?? {};
    launch.mockRestore();
    await runner.open(`${site.origin}/plain`);
    await runner.open(`${site.origin}/more`);
    await site.next('/more').toMatchObject({ headless: false, driven: true });
    if (isMac) {
      await expect.poll(windowsOnMac, { timeout: 15_000 }).toEqual([]);
    } else {
      expect(env?.DISPLAY).toMatch(/^:\d+$/);
      expect(env?.DISPLAY).not.toBe(process.env.DISPLAY);
      // Nor can someone else on this machine look at it.
      expect(await letsIn(env?.DISPLAY ?? '')).toBe(false);
      expect(await letsIn(process.env.DISPLAY ?? '')).toBe(true);
    }
    await runner.stop();
  });

  it.runIf(isMac)('shows for a moment when it has to, and goes away again', async () => {
    const launch = vi.spyOn(chromium, 'launchPersistentContext');
    const runner = await open(await testHost(true));
    const context = await launch.mock.results.at(-1)?.value;
    launch.mockRestore();
    await runner.open(`${site.origin}/plain`);
    const windows = () => expect.poll(windowsOnMac, { timeout: 15_000 });
    await windows().toEqual([]);
    const away = await inFront(context.pages()[0]);
    // Another test can have a window there for a moment too.
    await windows().toHaveLength(1);
    away();
    await windows().toEqual([]);
    await runner.stop();
  });

  // On a Mac there is always something that draws.
  it.skipIf(isMac)('is not ready before it draws, however long that takes', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'matcha-slow-'));
    const [late, slow] = [join(folder, 'late'), join(folder, 'chromium')];
    const path = process.env.MATCHA_CHROMIUM ?? (await new OwnChromium().path());
    await writeFile(late, '#!/bin/sh\nsleep 6\nexec "$@"\n', { mode: 0o700 });
    // Chromium only takes such a helper when it has no protection.
    const flags = `--no-sandbox --no-zygote --gpu-launcher="${late}"`;
    await writeFile(slow, `#!/bin/sh\nexec "${path}" ${flags} "$@"\n`, { mode: 0o700 });
    const runner = await open(await testHost(true, true, slow));
    const { tab, lines } = await runner.open(`${site.origin}/plain`);
    const ref = /"Press" \[(e\d+)\]/.exec(lines.join('\n'))?.[1] ?? '';
    const { added } = await runner.act(tab, { do: 'click', ref });
    expect(added.join()).toContain('Thanks');
    await runner.stop();
    await rm(folder, { recursive: true, force: true });
  });

  it('has no tab that nobody asked for', async () => {
    const launch = vi.spyOn(chromium, 'launchPersistentContext');
    const runner = await open(await testHost(true));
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

  it('says what helps at a check for robots', async () => {
    const all = [{ window: true }, { window: false }];
    for (const { window } of all) {
      const runner = await open(await testHost(true, window));
      const { notices } = await runner.open(`${site.origin}/check`);
      expect(notices.join()).toMatch(/matcha ask help .* --tab t\d --env shop$/);
      expect(notices.join().includes('Xvfb')).toBe(!window);
      await runner.stop();
    }
  });

  it('is over when a person closes theirs, and they stay signed in', async () => {
    const host = await testHost(true);
    const runner = await open(host);
    const { tab } = await runner.open(`${site.origin}/person`);
    const lent = await host.lend?.(runner, tab);
    await lent?.closed;
    const back = await open(host);
    await back.open(`${site.origin}/after`);
    await site.next('/after').toMatchObject({ cookies: ['person-long=1', 'person=1'] });
    await back.stop();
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
  const nothing = { profile: tmpdir(), args: [], env: process.env };
  await expect(openOrdinary(process.execPath, nothing)).rejects.toThrow('did not open');
  await expect(openOrdinary('/no/such/browser', nothing)).rejects.toThrow('did not open');
});
