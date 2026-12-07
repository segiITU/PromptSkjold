import { defineConfig } from '@playwright/test';

/** The file-check benchmark (file-throughput.bench.ts); not part of the test runs. */
export default defineConfig({
  testDir: __dirname,
  testMatch: /file-throughput\.bench\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1200, height: 800 },
    trace: 'off',
    screenshot: 'off',
  },
});
