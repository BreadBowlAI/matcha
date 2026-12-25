import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chromiumHost } from '../src/index.ts';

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
