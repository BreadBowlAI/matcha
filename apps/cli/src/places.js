import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Plain JavaScript, because matcha.js needs it before anything else is loaded.

/** Everything Matcha keeps. Treat this folder like a password. */
export const home = () => resolve(process.env.MATCHA_HOME ?? join(homedir(), '.matcha'));

/**
 * How the command line finds the Matcha running on this machine.
 * @typedef {{ url: string, key: string, pid: number }} Here
 */
export const hereFile = () => join(home(), 'here.json');
export const logFile = () => join(home(), 'matcha.log');
