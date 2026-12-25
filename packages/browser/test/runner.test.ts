import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runnerContract } from '@matcha/testkit';
import { afterAll } from 'vitest';
import { chromiumHost } from '../src/index.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

runnerContract('Chromium', async () => {
  const root = await mkdtemp(join(tmpdir(), 'matcha-runner-'));
  folders.push(root);
  return chromiumHost({
    folder: ({ id }) => join(root, id),
    executablePath: process.env.MATCHA_CHROMIUM,
    allowPrivateNetwork: true,
    unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
});
