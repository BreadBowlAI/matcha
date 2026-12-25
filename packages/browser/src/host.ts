import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type Environment, type Runner, type RunnerHost, sealed } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { chromium } from 'playwright-core';
import { ChromiumRunner } from './runner.ts';

export interface ChromiumOptions {
  /** Where an environment keeps its browser files. Treat this folder like a password. */
  folder: (environment: Environment) => string;
  /** Leave out to use the one Playwright downloaded. */
  executablePath?: string | undefined;
  allowPrivateNetwork?: boolean | undefined;
  /** Turns off Chromium's own protection. For testing only. */
  unsafeNoSandbox?: boolean | undefined;
  saveEveryMs?: number | undefined;
}

/** Runs one Chromium per environment on this machine. */
export function chromiumHost(options: ChromiumOptions): RunnerHost {
  /** What is behind each sealed door, for the one thing that may not come out of it. */
  const behind = new WeakMap<Runner, ChromiumRunner>();
  const sessionFile = (folder: string) => join(folder, 'session.json');
  return {
    async start({ environment, secrets, keep }) {
      const folder = options.folder(environment);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const { locale, timezone, screen } = environment.settings;
      const context = await chromium
        .launchPersistentContext(join(folder, 'profile'), {
          headless: true,
          chromiumSandbox: !options.unsafeNoSandbox,
          acceptDownloads: false,
          // Playwright would close Chromium at once. Matcha saves first, then closes it.
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
          viewport: screen ?? { width: 1280, height: 800 },
          // The full Chromium. Playwright's smaller one is not what sites expect to meet.
          ...(options.executablePath
            ? { executablePath: options.executablePath }
            : { channel: 'chromium' }),
          ...(locale && { locale }),
          ...(timezone && { timezoneId: timezone }),
        })
        .catch((error: Error) => {
          throw new MatchaError('INTERNAL', explain(error.message));
        });
      const runner = new ChromiumRunner({
        context,
        secrets,
        keep,
        sessionFile: sessionFile(folder),
        allowPrivate: options.allowPrivateNetwork ?? false,
        saveEveryMs: options.saveEveryMs ?? 15_000,
      });
      await runner.restore();
      const door = sealed(runner, () => runner.toHide());
      behind.set(door, runner);
      return door;
    },
    async copy(from, to, sites) {
      const runner = behind.get(from);
      if (!runner) throw new Error('That runner is not from this host.');
      const folder = options.folder(to);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      return runner.copyTo(sessionFile(folder), sites);
    },
  };
}

function explain(message: string): string {
  if (/sandbox/i.test(message)) {
    return "Chromium's sandbox is blocked on this system. See docs/08-security.md, 'The Chromium sandbox'.";
  }
  if (/executable doesn't exist/i.test(message)) {
    return 'Chromium is not installed. Run: pnpm browser:install';
  }
  return `Chromium did not start. ${message.split('\n')[0]}`;
}
