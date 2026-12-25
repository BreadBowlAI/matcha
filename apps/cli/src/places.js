import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Plain JavaScript, because matcha.js needs it before anything else is loaded.

/** Everything Matcha keeps. Treat this folder like a password. */
export const home = () => resolve(process.env.MATCHA_HOME ?? join(homedir(), '.matcha'));

/**
 * How the command line finds the Matcha running on this machine. After a crash this is still
 * there, and some other program may answer at that address. So nobody gets the key, or any words,
 * before they answer `hello` with `proof`. Only the Matcha that wrote them knows both.
 * @typedef {{ url: string, key: string, pid: number, hello: string, proof: string }} Here
 */
export const hereFile = () => join(home(), 'here.json');
/** How long it may take to prove that it is ours. */
export const PROOF_MS = 5_000;
export const logFile = () => join(home(), 'matcha.log');
