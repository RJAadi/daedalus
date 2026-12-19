/**
 * The end-to-end suite: Chromium at 1440×900 against the built app, one
 * server per worker (fixtures.ts); global-setup.ts builds the app first.
 * drawio.spike.spec.ts serves the draw.io bundle with its own server. The
 * repo root's playwright.config.ts re-exports this, so every path here is
 * absolute.
 *
 * perf.spec.ts is a project of its own: its budgets are measured with no
 * other test's browser running beside it. A plain `playwright test` runs it
 * after the rest (and not when any of the rest fails); `npm run e2e`
 * (scripts/e2e.mjs) runs the rest, then it, on one worker, either way.
 */

import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { LOCALE, VIEWPORT, ZONE } from './fixtures.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  testDir: here('.'),
  testMatch: '*.spec.ts',
  outputDir: here('../test-results'),
  globalSetup: here('./global-setup.ts'),
  timeout: 60_000,
  expect: { timeout: 5_000 },
  // Spec files spread over the workers; the tests in one file run in order, on its worker's server
  workers: 2,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  reportSlowTests: null,
  use: {
    ...devices['Desktop Chrome'],
    viewport: VIEWPORT,
    timezoneId: ZONE,
    locale: LOCALE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', testIgnore: /perf\.spec\.ts$/ },
    { name: 'perf', testMatch: /perf\.spec\.ts$/, dependencies: ['chromium'], outputDir: here('../test-results/perf') },
  ],
});
