import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { chromiumHost } from '../src/index.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

/** A real Chromium that keeps its environments in a folder of its own. */
export async function testHost(
  screen = false,
  window = true,
  executablePath = process.env.MATCHA_CHROMIUM,
) {
  const root = await mkdtemp(join(tmpdir(), 'matcha-runner-'));
  folders.push(root);
  return chromiumHost({
    folder: ({ id }) => join(root, id),
    executablePath,
    allowPrivateNetwork: true,
    screen,
    window,
    unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
}
