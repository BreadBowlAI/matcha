#!/usr/bin/env node
/**
 * What runs when someone types "matcha". It hands the words to the Matcha that runs here, and
 * prints what comes back. It loads the rest only when nothing runs yet, or when the words need
 * this terminal.
 *
 * Every command waits for this file, so it is plain JavaScript with very little to load. As
 * TypeScript it would start twice as slowly, and with the rest loaded eight times as slowly.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { isatty } from 'node:tty';
import { hereFile, home, PROOF_MS, version } from './places.js';

/** @import { Said } from './run.ts' */
/** @import { Here } from './places.js' */

/** @returns {Here | undefined} */
function running() {
  if (process.env.MATCHA_URL) return undefined;
  try {
    const here = JSON.parse(readFileSync(hereFile(), 'utf8'));
    process.kill(here.pid, 0); // Only looks if it is still there.
    return here;
  } catch {
    return undefined;
  }
}

/**
 * Nothing means that these words were not carried out, and are safe to try again.
 * The HTTP is done by hand: loading Node's own client would double the time.
 * @param {Here} here
 * @param {string[]} words
 * @returns {Promise<Said | undefined>}
 */
function ask({ url, key, hello, proof }, words) {
  const { host, hostname, port } = new URL(url);
  const body = JSON.stringify({ words, env: process.env.MATCHA_ENV, input });
  return new Promise((resolve) => {
    let isSent = false;
    /** @type {Buffer[]} */
    let chunks = [];
    /** @param {string[]} head */
    const send = (head, text = '') =>
      socket.write(`${[...head, `host: ${host}`].join('\r\n')}\r\n\r\n${text}`);
    const socket = connect(Number(port), hostname, () =>
      send(['GET /health HTTP/1.1', `authorization: Hello ${hello}`]),
    );
    socket.setTimeout(PROOF_MS, () => socket.destroy());
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      if (isSent || !proof || !Buffer.concat(chunks).includes(`"${proof}"`)) return;
      isSent = true;
      chunks = [];
      socket.setTimeout(0);
      const length = `content-length: ${Buffer.byteLength(body)}`;
      send(['POST /typed HTTP/1.0', `authorization: Bearer ${key}`, length], body);
    });
    socket.on('error', () => {}); // "close" comes next.
    socket.on('close', () => {
      const answer = Buffer.concat(chunks).toString('utf8');
      const status = answer.split(' ', 2)[1] ?? '';
      if (!isSent || status.startsWith('4')) return resolve(undefined);
      try {
        const said = JSON.parse(answer.slice(answer.indexOf('\r\n\r\n')));
        resolve('code' in said ? said : undefined);
      } catch {
        const err = 'Matcha stopped before it was done. Look first at what did happen.';
        resolve({ err: `${err}\nNext: matcha status`, code: 1 });
      }
    });
  });
}

// "matcha look t1 | head" closes the pipe early. That is not an error.
process.stdout.on('error', (error) => {
  if (!('code' in error) || error.code !== 'EPIPE') throw error;
});

const words = process.argv.slice(2);
const [first] = words;
/** What these take comes in on the lines below. */
const isBelow = first === 'all' || words.join(' ') === 'run' || words.includes('-');
const input = isBelow ? piped() : undefined;

/** What comes in from another command, or from the lines below this one. */
function piped() {
  try {
    // Someone who types only "matcha run" wants to know how that goes.
    return words.length === 1 && first === 'run' && isatty(0) ? '' : readFileSync(0, 'utf8');
  } catch {
    return undefined;
  }
}

/** Node keeps what it has compiled, so loading everything takes half as long the next time. */
async function doItHere() {
  const { enableCompileCache } = await import('node:module');
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  enableCompileCache(join(home(), 'compiled'));
  const { main } = await import('./main.ts');
  return main(words, input);
}

const here = running();
if (here?.notice && first !== '--version') process.stderr.write(`! ${here.notice}\n`);
/** What the Matcha that runs here says to it. "check" is about this one, and that can be another. */
const told =
  first === '--version'
    ? { out: version, code: 0 }
    : here && first !== 'check'
      ? await ask(here, words)
      : undefined;
/** @type {Said} */
const { out, err, code } = told ?? (await doItHere());
if (out !== undefined) process.stdout.write(`${out}\n`);
if (err !== undefined) process.stderr.write(`${err}\n`);
if (told && here && here.version !== version) {
  // It would lose the links that a person has open, so it is not stopped by itself.
  const other = here.version ? `Matcha ${here.version}` : 'An older Matcha';
  process.stderr.write(
    `! ${other} still runs here, and this is ${version}. To switch: matcha stop\n`,
  );
}
process.exitCode = code;
