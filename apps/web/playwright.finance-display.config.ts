import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const outDir = resolve(
  __dirname,
  '../../node_modules/.cache/finance-pages-fixture'
);

export default defineConfig({
  testDir: './e2e',
  testMatch: 'finance-display-settings.fixture.ts',
  fullyParallel: true,
  workers: 4,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:5214',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    // A built fixture: the dev server compiles too slowly on a busy machine.
    command: ['build --emptyOutDir', 'preview']
      .map(
        (step) =>
          `node node_modules/vite/bin/vite.js ${step} --config packages/ui/fixtures/finance-pages/vite.config.ts --outDir "${outDir}"`
      )
      .join(' && '),
    cwd: resolve(__dirname, '../..'),
    url: 'http://127.0.0.1:5214',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
