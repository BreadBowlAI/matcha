import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { lastWindowClosed } from '../src/mac.ts';

const over = new AbortController();
afterEach(() => over.abort());

it('knows that a window is closed when Chromium lets go of the profile, and goes on', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-mac-'));
  const profile = join(folder, 'profile');
  await mkdir(join(profile, 'Default'), { recursive: true });
  // Holds a file in there from its first line to its second, and one beside it for ever.
  const code = `const fs = require('node:fs'), [, profile] = process.argv; let file;
    fs.openSync(profile + '/Local State', 'w');
    process.stdin.on('data', () => {
      if (file) file = fs.closeSync(file); else file = fs.openSync(profile + '/Default/Cookies', 'w');
      console.log('done');
    });`;
  const program = spawn(process.execPath, ['-e', code, profile]);
  // On a busy computer, two words that come right after each other are one.
  const say = async (word: string) => {
    program.stdin.write(word);
    await once(program.stdout, 'data');
  };
  let isClosed = false;
  const closed = lastWindowClosed(program.pid ?? 0, profile, over.signal).then(() => {
    isClosed = true;
  });
  const later = () => new Promise((resolve) => setTimeout(resolve, 2500));
  await later();
  expect(isClosed, 'before the first window').toBe(false);
  await say('open');
  await later();
  expect(isClosed, 'while it is open').toBe(false);
  await say('close');
  // On a busy computer, a look can take longer than all this time. Then nobody saw a window, so there is one more.
  while (!(await Promise.race([closed.then(() => true), later().then(later)]))) {
    await say('open');
    await later();
    await say('close');
  }
  expect(program.exitCode).toBe(null);
  program.kill();
  await rm(folder, { recursive: true });
});
