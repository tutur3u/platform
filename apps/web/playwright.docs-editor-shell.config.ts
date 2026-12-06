import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'docs-editor-shell-layout.fixture.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices['Desktop Chrome'],
    baseURL:
      process.env.DOCS_EDITOR_SHELL_FIXTURE_URL ?? 'http://127.0.0.1:5215',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
