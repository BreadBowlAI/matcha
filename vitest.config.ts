import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Each browser test has a Chromium of its own, and uses about two cores.
    maxConcurrency: Math.max(4, Math.min(12, Math.floor(availableParallelism() / 2))),
  },
});
