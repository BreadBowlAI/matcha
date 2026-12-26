import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { MatchaError } from '@matcha/protocol';
import { type Here, hereFile, home, logFile, PROOF_MS } from './places.js';

const START_MS = 20_000;
/** When ours stopped because another was first, that one is nearly there. */
const OTHER_MS = 3_000;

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
    const answer = await fetch(new URL('/health', here.url), {
      headers: { authorization: `Hello ${here.hello}` },
      signal: AbortSignal.timeout(PROOF_MS),
    });
    const { proof } = (await answer.json()) as { proof?: string };
    return proof && proof === here.proof ? here : undefined;
  } catch {
    return undefined;
  }
}

/** Starts the one here without waiting for it, so that it is ready when a command needs it. */
export async function prepare(): Promise<void> {
  if (!process.env.MATCHA_URL && !(await running())) launch();
}

function launch(): ChildProcess {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(), 'a', 0o600);
  const matcha = join(import.meta.dirname, 'matcha.js');
  const child = spawn(process.execPath, [matcha, 'serve', '--port', '0', '--ready'], {
    detached: true,
    stdio: ['ignore', log, log],
    cwd: home(),
  });
  closeSync(log);
  child.unref();
  return child;
}

async function start(): Promise<Here> {
  let deadline = Date.now() + START_MS;
  // Another command may have started one at the same moment. Ours then stops, and that is fine.
  launch().once('exit', () => {
    deadline = Date.now() + OTHER_MS;
  });
  while (Date.now() < deadline) {
    const here = await running();
    if (here?.notice) console.error(`! ${here.notice}`);
    if (here) return here;
    await sleep(25);
  }
  throw new MatchaError('INTERNAL', `Matcha could not start. Its log is ${logFile()}`);
}
