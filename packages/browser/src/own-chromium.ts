import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { MatchaError } from '@matcha/protocol';
import { chromium } from 'playwright-core';
import { soon } from './loading.ts';

/** How long a command waits for it. Many agents give up on a command after two minutes. */
const PATIENCE_MS = 90_000;

/** Where Chromium comes from. */
export interface Source {
  /** Where it is, once all of it is here. */
  find(): string | undefined;
  /** Gets it. `tell` hears how far that is, like "40% of 164.7 MiB". */
  get(tell: (far: string) => void): Promise<void>;
}

/** The Chromium that Matcha goes with. It is big, so it only comes when it is needed. */
export class OwnChromium {
  readonly #from: Source;
  #coming: Promise<void> | undefined;
  #far = '';

  constructor(from: Source = fromPlaywright()) {
    this.#from = from;
  }

  get isHere(): boolean {
    return this.#from.find() !== undefined;
  }

  /** Gets it, once for everyone who asks. If that does not work, the next one tries again. */
  async get(tell?: (far: string) => void): Promise<void> {
    if (this.isHere) return;
    this.#coming ??= this.#from
      .get((far) => {
        this.#far = far;
        tell?.(far);
      })
      .finally(() => {
        this.#coming = undefined;
        this.#far = '';
      });
    await this.#coming;
  }

  /** Where it is. Waits until it is here, but not longer than agents wait for a command. */
  async path(ms = PATIENCE_MS): Promise<string> {
    const here = this.#from.find();
    if (here) return here;
    const isLate = await soon(
      this.get().then(() => false),
      ms,
      true,
    );
    const path = this.#from.find();
    if (path) return path;
    const far = this.#far && `, and has ${this.#far}`;
    throw isLate
      ? new MatchaError(
          'ENV_BUSY',
          `Matcha is still getting its browser, Chromium${far}. That is only this once. Type the same again in a minute.`,
        )
      : new MatchaError('INTERNAL', 'Chromium came in, but it is not where it should be.');
  }
}

/** Playwright's own package. In it is a small program that gets the Chromium it goes with. */
export const playwrightCli = () =>
  join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');

/**
 * A folder of our own. In the one that Playwright normally uses, it throws away every browser that
 * it thinks nobody uses any more, and that could be someone else's.
 */
function ownFolder(): string {
  const caches =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(caches, 'matcha');
}

interface Places {
  /** What gets it. */
  program?: string;
  /** Where it goes. */
  folder?: string;
  /** Where Playwright itself would look for it. */
  usual?: string;
}

export function fromPlaywright({
  program = playwrightCli(),
  folder = ownFolder(),
  usual = chromium.executablePath(),
}: Places = {}): Source {
  // Like …/ms-playwright/chromium-1260/chrome-linux64/chrome
  const parts = /^(.*)[\\/](chromium[^\\/]*-\d+)[\\/](.+)$/.exec(usual);
  const [, shared = '', name = '', rest = ''] = parts ?? [];
  return {
    find: () =>
      [shared, folder]
        .map((one) => join(one, name))
        .filter((one) => parts && existsSync(join(one, 'INSTALLATION_COMPLETE')))
        .map((one) => join(one, rest))[0],
    get: (tell) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [program, 'install', '--no-shell', 'chromium'], {
          env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: folder },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let said = '';
        const hear = (chunk: string) => {
          said += chunk;
          // After Chromium comes a small helper. How far that is tells nobody anything.
          const [, first = ''] = said.split('Downloading ');
          const far = first.match(/\d+% of [\d.]+ \w+/g)?.at(-1);
          if (far) tell(far);
        };
        child.stdout.setEncoding('utf8').on('data', hear);
        child.stderr.setEncoding('utf8').on('data', hear);
        child.once('error', reject);
        child.once('close', (code) => {
          if (code === 0) return resolve();
          const reasons = [...said.matchAll(/Error: (.+)/g)].map(([, reason = '']) => reason);
          const why = reasons.find((reason) => !/^(Failed to|Download failure)/.test(reason));
          reject(
            new MatchaError(
              'INTERNAL',
              `Chromium, the browser, did not come in${why ? `: ${why}` : ''}. Try again, or set MATCHA_CHROMIUM to where a Chrome or Chromium is on this machine.`,
            ),
          );
        });
      }),
  };
}
