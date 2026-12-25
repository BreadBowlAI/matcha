import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Environment, type Runner, type RunnerHost, sealed } from '@matcha/core';
import { privateHostRules } from '@matcha/courier';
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
    async start({ environment, secrets, toHide, keep }) {
      const folder = options.folder(environment);
      const profile = join(folder, 'profile');
      await switchOffHelpers(profile);
      const { locale, timezone, screen } = environment.settings;
      const context = await chromium
        .launchPersistentContext(profile, {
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
          args: options.allowPrivateNetwork
            ? []
            : [`--host-resolver-rules=${privateHostRules(proxies())}`],
          ...(locale && { locale }),
          ...(timezone && { timezoneId: timezone }),
        })
        .catch((error: Error) => {
          throw new MatchaError('INTERNAL', explain(error.message));
        });
      const runner = new ChromiumRunner({
        name: environment.id,
        context,
        secrets,
        toHide,
        keep,
        sessionFile: sessionFile(folder),
        allowPrivate: options.allowPrivateNetwork ?? false,
        saveEveryMs: options.saveEveryMs ?? 15_000,
        learns: !environment.only_me,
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

/** Where Chromium looks for the way out, when a network has only one. */
const proxies = () =>
  ['http_proxy', 'https_proxy', 'all_proxy'].flatMap((name) => [
    process.env[name],
    process.env[name.toUpperCase()],
  ]);

/**
 * Chromium wants to help with passwords and forms. It asks Google whether a password was leaked,
 * and if so it opens a warning that nobody sees here and that takes every click from then on.
 * Matcha has a vault for this, so all of it is off.
 */
async function switchOffHelpers(profile: string): Promise<void> {
  const file = join(profile, 'Default', 'Preferences');
  await mkdir(join(profile, 'Default'), { recursive: true, mode: 0o700 });
  const old = await readFile(file, 'utf8')
    .then(JSON.parse)
    .catch(() => ({}));
  const settings = {
    ...old,
    credentials_enable_service: false,
    profile: {
      ...old.profile,
      password_manager_enabled: false,
      password_manager_leak_detection: false,
    },
    autofill: { ...old.autofill, profile_enabled: false, credit_card_enabled: false },
  };
  await writeFile(file, JSON.stringify(settings), { mode: 0o600 });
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
