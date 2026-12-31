// The Playwright of this project, so there is nothing more to install.
import { createRequire } from 'node:module';

export const { chromium } = createRequire(
  new URL('../../packages/browser/package.json', import.meta.url),
)('playwright-core');
