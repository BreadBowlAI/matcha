import { spawn } from 'node:child_process';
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
      if (file) fs.closeSync(file); else file = fs.openSync(profile + '/Default/Cookies', 'w');
    });`;
  const program = spawn(process.execPath, ['-e', code, profile]);
  let isClosed = false;
  const closed = lastWindowClosed(program.pid ?? 0, profile, over.signal).then(() => {
    isClosed = true;
  });
  const later = () => new Promise((resolve) => setTimeout(resolve, 2500));
  await later();
  expect(isClosed, 'before the first window').toBe(false);
  program.stdin.write('open');
  await later();
  expect(isClosed, 'while it is open').toBe(false);
  program.stdin.write('close');
  await closed;
  expect(program.exitCode).toBe(null);
  program.kill();
  await rm(folder, { recursive: true });
});
