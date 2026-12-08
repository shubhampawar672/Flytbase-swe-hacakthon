import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1, // fault injection is global, so tests must not run in parallel
  fullyParallel: false,
  retries: 1, // a test that only passes on retry is reported as flaky
  reporter: [['list'], ['json', { outputFile: 'report/results.json' }]],
  outputDir: 'report/artifacts',
  use: {
    baseURL: process.env.APP_URL ?? 'http://localhost:4010',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    viewport: { width: 1280, height: 800 },
  },
});
