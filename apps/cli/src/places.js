import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Plain JavaScript, because matcha.js needs it before anything else is loaded.

/** @type {{ name: string, version: string }} */
export const { name, version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

/** Everything Matcha keeps. Treat this folder like a password. */
export const home = () => resolve(process.env.MATCHA_HOME ?? join(homedir(), '.matcha'));

/**
 * How the command line finds the Matcha running on this machine. After a crash this is still
 * there, and some other program may answer at that address. So nobody gets the key, or any words,
 * before they answer `hello` with `proof`. Only the Matcha that wrote them knows both. `notice` is
 * for whoever types the next command: why that takes long.
 * @typedef {{ url: string, key: string, pid: number, hello: string, proof: string, version: string, notice?: string }} Here
 */
export const hereFile = () => join(home(), 'here.json');
/** How long it may take to prove that it is ours. */
export const PROOF_MS = 5_000;
export const logFile = () => join(home(), 'matcha.log');
