import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { MatchaError } from '@matcha/protocol';
import { type Here, hereFile, home, logFile } from './places.ts';

const START_MS = 20_000;

/** The Matcha to talk to: one on a server, or the one here, started if it isn't running. */
export async function reach(): Promise<{ url: string; key: string }> {
  const { MATCHA_URL: url, MATCHA_KEY: key } = process.env;
  if (url) {
    if (!key) throw new MatchaError('BAD_INPUT', 'MATCHA_URL is set, but MATCHA_KEY is not.');
    return { url, key };
  }
  return (await running()) ?? (await start());
}

/** The Matcha on this machine, if there is one. */
export async function running(): Promise<Here | undefined> {
  const text = await readFile(hereFile(), 'utf8').catch(() => undefined);
  if (!text) return undefined;
  const here = JSON.parse(text) as Here;
  try {
    const answer = await fetch(new URL('/health', here.url), { signal: AbortSignal.timeout(2000) });
    return ((await answer.json()) as { matcha?: boolean }).matcha ? here : undefined;
  } catch {
    return undefined;
  }
}

async function start(): Promise<Here> {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(), 'a', 0o600);
  // The same file that is running now: main.ts here, main.js once built.
  const main = process.argv[1] ?? join(import.meta.dirname, 'main.ts');
  const child = spawn(process.execPath, [main, 'serve', '--port', '0'], {
    detached: true,
    stdio: ['ignore', log, log],
    cwd: home(),
  });
  closeSync(log);
  child.unref();
  let ended = false;
  child.once('exit', () => {
    ended = true;
  });
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    const here = await running();
    if (here) return here;
    // Another command may have started one at the same moment. Ours then stops, and that is fine.
    if (ended) {
      await sleep(500);
      const other = await running();
      if (other) return other;
      break;
    }
    await sleep(50);
  }
  throw new MatchaError('INTERNAL', `Matcha could not start. Its log is ${logFile()}`);
}
