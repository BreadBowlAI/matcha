import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // Keeps every test away from the Matcha you really use. One that forgets to say where its home
    // is fails, because there can be no folder inside this file.
    env: { MATCHA_HOME: `${fileURLToPath(import.meta.url)}/home`, MATCHA_URL: '' },
    // On a slow computer everything takes ten times as long.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 20_000 } },
    // Each browser test has a Chromium of its own, and uses about two cores. With too many at once a small
    // computer is so slow that what a page does in a moment takes seconds.
    maxConcurrency: Math.max(2, Math.min(12, Math.floor(availableParallelism() / 2))),
  },
});
