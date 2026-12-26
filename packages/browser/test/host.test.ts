import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Runner } from '@matcha/core';
import { privateHostRules } from '@matcha/courier';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { wayOut } from '../src/host.ts';
import { chromiumHost } from '../src/index.ts';

/** A site that sends on whoever asks for that, and otherwise says something private. */
async function startSite() {
  const site = createServer((request, response) => {
    const to = new URL(request.url ?? '', 'http://x').searchParams.get('to');
    response.setHeader('access-control-allow-origin', '*');
    if (to) response.writeHead(302, { location: to });
    response.end('<h1>Something private</h1>');
  }).listen(0);
  await once(site, 'listening');
  return { site, port: (site.address() as AddressInfo).port };
}
const launch = (rules: string[], env = process.env) =>
  chromium.launch({
    ...(process.env.MATCHA_CHROMIUM
      ? { executablePath: process.env.MATCHA_CHROMIUM }
      : { channel: 'chromium' }),
    chromiumSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX !== '1',
    args: [`--host-resolver-rules=${rules.join(', ')}`],
    env: env as Record<string, string>,
  });

test('a public page can not lead to this machine or network', async () => {
  const { site, port } = await startSite();
  const browser = await launch([
    privateHostRules(['my-machine']),
    // These look a little like private ones.
    ...['public.test', '10.client.test', '127.a.b.test', 'mylocal.test'].map(
      (host) => `MAP ${host} 127.0.0.1`,
    ),
  ]);
  try {
    const home = `http://public.test:${port}/`;
    const hosts = [
      ...['127.0.0.1', '127.9.8.7', '2130706433', '10.0.0.1', '192.168.1.10', '172.31.0.1'],
      ...['100.127.0.1', '169.254.169.254', '[::1]', '[::ffff:127.0.0.1]', 'localhost'],
      ...['localhost.', 'app.localhost', 'app.localhost.', 'localhost.localdomain', 'my-machine'],
      ...['ip6-localhost', 'ip6-loopback.', 'printer.local'],
    ];
    const other = await browser.newPage();
    await other.goto(home);
    for (const host of hosts) {
      const away = `http://${host}:${port}/`;
      const page = await browser.newPage();
      await expect(page.goto(`${home}?to=${encodeURIComponent(away)}`), host).rejects.toThrow(
        'ERR_NAME_NOT_RESOLVED',
      );
      await page.close();
      const asks = other.evaluate((url) => fetch(url, { mode: 'no-cors' }).then(() => 1), away);
      await expect(asks, host).rejects.toThrow('Failed to fetch');
    }
    for (const host of ['10.client.test', '127.a.b.test', 'mylocal.test']) {
      await other.goto(`http://${host}:${port}/`);
      expect(await other.textContent('h1'), host).toBe('Something private');
    }
  } finally {
    await browser.close();
    site.close();
  }
});

test('the way out can be on this machine, without opening the rest of it', {
  // Elsewhere Chromium asks the system for the way out, and not these variables.
  skip: process.platform !== 'linux',
}, async () => {
  const { site, port } = await startSite();
  const asked: (string | undefined)[] = [];
  const proxy = createServer((request, response) => {
    asked.push(request.url);
    response.end('<h1>From far away</h1>');
  }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const given = `127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const { env, rules } = wayOut({
    ...process.env,
    http_proxy: `http://${given}`,
    HTTP_PROXY: given,
  });
  expect([env.http_proxy, env.HTTP_PROXY].join()).not.toContain('127.0.0.1');
  const browser = await launch([...rules, privateHostRules()], env);
  try {
    const page = await browser.newPage();
    await page.goto('http://public.test/');
    expect(await page.textContent('h1')).toBe('From far away');
    expect(asked).toContain('http://public.test/');
    const local = page.evaluate((url) => fetch(url).then(() => 1), `http://127.0.0.1:${port}/`);
    await expect(local).rejects.toThrow('Failed to fetch');
  } finally {
    await browser.close();
    site.close();
    proxy.close().closeAllConnections();
  }
});

test('a way out that is somewhere else stays as it is', () => {
  const env = { https_proxy: 'https://proxy.example.com:8443', NO_PROXY: '10.0.0.0/8' };
  expect(wayOut(env)).toEqual({ env, rules: [] });
});

/** Starts the browser of one environment, again and again. */
async function inFolder(work: (folder: string, start: () => Promise<Runner>) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-host-'));
  const host = chromiumHost({
    folder: () => folder,
    executablePath: process.env.MATCHA_CHROMIUM,
    unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
  const start = () =>
    host.start({
      environment: { tenant: 'local', id: 'main', settings: {} },
      secrets: async () => [],
      toHide: async () => [],
      keep: async () => {},
      manifests: async () => [],
    });
  await work(folder, start).finally(() => rm(folder, { recursive: true, force: true }));
}

test('a long name for the temporary folder is no reason to stay closed', () =>
  inFolder(async (folder, start) => {
    const before = process.env.TMPDIR;
    process.env.TMPDIR = join(folder, 'long'.repeat(20));
    await mkdir(process.env.TMPDIR);
    try {
      await (await start()).stop();
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
  }));

test('what was saved opens when it is older, and is left alone when it is newer', () =>
  inFolder(async (folder, start) => {
    const file = join(folder, 'session.json');
    const older = { cookies: [], tabs: [{ id: 't7', url: 'about:blank' }], nextTab: 8 };
    await writeFile(file, JSON.stringify(older));
    const runner = await start();
    expect(await runner.tabs()).toMatchObject([{ tab: 't7' }]);
    await runner.stop();
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ format: 1, nextTab: 8 });

    const newer = JSON.stringify({ ...older, format: 2 });
    await writeFile(file, newer);
    await expect(start()).rejects.toThrow('A newer Matcha made the environment main. Update');
    expect(await readFile(file, 'utf8')).toBe(newer);
  }));

test('a browser that can not be given its session back does not stay behind', () =>
  inFolder(async (folder, start) => {
    const file = join(folder, 'session.json');
    await writeFile(file, JSON.stringify({ cookies: [{ name: 'broken' }] }));
    await expect(start()).rejects.toThrow();
    // Chromium lets nobody else use these files while it runs.
    await rm(file);
    await (await start()).stop();
  }));

test("Chromium's own password and form helpers stay off", () =>
  inFolder(async (folder, start) => {
    for (const time of ['first', 'second']) {
      await (await start()).stop();
      // Chromium writes this file again when it stops, so these are the ones it used.
      const file = join(folder, 'profile', 'Default', 'Preferences');
      const settings = JSON.parse(await readFile(file, 'utf8'));
      expect(settings.extensions, time).toBeDefined();
      expect(settings, time).toMatchObject({
        credentials_enable_service: false,
        profile: { password_manager_enabled: false, password_manager_leak_detection: false },
        autofill: { profile_enabled: false, credit_card_enabled: false },
      });
    }
  }));
