import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAIN, MatchaError } from '@matcha/protocol';
import { type Here, hereFile, home, logFile, PROOF_MS } from './places.js';

const START_MS = 20_000;
/** What one ends with when it was started by a command, and another has this folder already. */
export const TAKEN = 3;
/**
 * When a browser breaks, some computers write all of its memory to the disk, with the logins that are in there. And
 * until that is done, nobody hears that it broke. What this starts can't be written down, and neither can its browsers.
 */
const UNWRITTEN = 'ulimit -c 0; exec "$0" "$@"';
/** How long that other one gets, before we look whether it is still there. */
const OTHER_MS = 2_000;

/**
 * The Matcha to talk to: one on a server, or the one here, started if it isn't running. Then the browser of
 * `env` starts with it.
 */
export async function reach(env?: string): Promise<{ url: string; key: string }> {
  const { MATCHA_URL: url, MATCHA_KEY: key } = process.env;
  if (url) {
    if (!key) throw new MatchaError('BAD_INPUT', 'MATCHA_URL is set, but MATCHA_KEY is not.');
    return { url, key };
  }
  return (await running()) ?? (await start(env));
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
export async function prepare(env?: string): Promise<void> {
  if (!process.env.MATCHA_URL && !(await running())) launch(env);
}

function launch(env = ''): ChildProcess {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(), 'a', 0o600);
  const matcha = join(import.meta.dirname, 'matcha.js');
  const words = [process.execPath, matcha, 'serve', '--port', '0', '--ready', env];
  const child = spawn('/bin/sh', ['-c', UNWRITTEN, ...words], {
    detached: true,
    stdio: ['ignore', log, log],
    cwd: home(),
  });
  closeSync(log);
  child.unref();
  return child;
}

async function start(env?: string): Promise<Here> {
  const deadline = Date.now() + START_MS;
  let ours = launch(env);
  let since = Date.now();
  while (Date.now() < deadline) {
    const here = await running();
    if (here?.notice) console.error(`! ${here.notice}`);
    if (here) return here;
    const end = ours.exitCode ?? ours.signalCode;
    if (end !== null && end !== TAKEN) break;
    // Another command started one at the same moment, or an old one is still saving. Then ours
    // stops, and that is fine. It only gets another go in case that was an old one.
    if (end === TAKEN && Date.now() - since > OTHER_MS) {
      ours = launch(env);
      since = Date.now();
    }
    await sleep(25);
  }
  const log = await readFile(logFile(), 'utf8').catch(() => '');
  const last = log.trim().split('\n').slice(-3).join('\n');
  throw new MatchaError(
    'INTERNAL',
    `Matcha could not start. Its log, ${logFile()}, ends with:\n${last}`,
  );
}

/**
 * The environment whose browser can start while Matcha does, when a command is about a page. An agent reads
 * the guide before its first command, and by then everything can be running.
 */
export function browserFor(first: string, request: object = {}): string | undefined {
  const isAboutPage = first === 'docs' || ['url', 'urls', 'tab'].some((one) => one in request);
  const { env = process.env.MATCHA_ENV ?? MAIN } = request as { env?: string };
  return isAboutPage ? env : undefined;
}
