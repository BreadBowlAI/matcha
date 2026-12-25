import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateHostRules } from '@matcha/courier';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { chromiumHost } from '../src/index.ts';

test('a public page can not lead to this machine or network', { timeout: 60_000 }, async () => {
  const site = createServer((request, response) => {
    const to = new URL(request.url ?? '', 'http://x').searchParams.get('to');
    if (to) response.writeHead(302, { location: to });
    response.end('<h1>Something private</h1>');
  }).listen(0);
  await once(site, 'listening');
  const { port } = site.address() as AddressInfo;
  const browser = await chromium.launch({
    ...(process.env.MATCHA_CHROMIUM && { executablePath: process.env.MATCHA_CHROMIUM }),
    chromiumSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX !== '1',
    args: [`--host-resolver-rules=MAP public.test 127.0.0.1, ${privateHostRules()}`],
  });
  try {
    const home = `http://public.test:${port}/`;
    for (const host of ['127.0.0.1', '2130706433', 'localhost', 'app.localhost', '[::1]']) {
      const away = `http://${host}:${port}/`;
      const page = await browser.newPage();
      await expect(page.goto(`${home}?to=${encodeURIComponent(away)}`), host).rejects.toThrow(
        'ERR_NAME_NOT_RESOLVED',
      );
      const other = await browser.newPage();
      await other.goto(home);
      const asks = other.evaluate((url) => fetch(url, { mode: 'no-cors' }), away);
      await expect(asks, host).rejects.toThrow('Failed to fetch');
    }
  } finally {
    await browser.close();
    site.close();
  }
});

test("Chromium's own password and form helpers stay off", { timeout: 60_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-host-'));
  const host = chromiumHost({
    folder: () => folder,
    executablePath: process.env.MATCHA_CHROMIUM,
    unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
  try {
    for (const time of ['first', 'second']) {
      const runner = await host.start({
        environment: { tenant: 'local', id: 'main', settings: {} },
        secrets: async () => [],
        toHide: async () => [],
        keep: async () => {},
      });
      await runner.stop();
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
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
