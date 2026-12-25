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
import { hereFile, home } from './places.js';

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
function ask({ url, key }, words) {
  const { host, hostname, port } = new URL(url);
  const body = JSON.stringify({ words, env: process.env.MATCHA_ENV, input });
  return new Promise((resolve) => {
    let isSent = false;
    /** @type {Buffer[]} */
    const chunks = [];
    const socket = connect(Number(port), hostname, () => {
      isSent = true;
      const head = [
        'POST /typed HTTP/1.0',
        `host: ${host}`,
        `authorization: Bearer ${key}`,
        `content-length: ${Buffer.byteLength(body)}`,
      ];
      socket.write(`${head.join('\r\n')}\r\n\r\n${body}`);
    });
    socket.on('data', (chunk) => chunks.push(chunk));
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
const input = words[0] === 'all' || words.includes('-') ? piped() : undefined;

/** What comes in from another command, or from the lines below this one. */
function piped() {
  try {
    return readFileSync(0, 'utf8');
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
const { out, err, code } = (here && (await ask(here, words))) ?? (await doItHere());
if (out !== undefined) process.stdout.write(`${out}\n`);
if (err !== undefined) process.stderr.write(`${err}\n`);
process.exitCode = code;
