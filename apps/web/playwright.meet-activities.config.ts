import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'meet-activities-smoke.fixture.ts',
    'meet-activities-ux.fixture.ts',
    'meet-activities-mira-draft.fixture.ts',
    'meet-activities-live-room.fixture.ts',
    'meet-activities-assessment.fixture.ts',
    'meet-activities-scenario.fixture.ts',
    'meet-presence-activities.fixture.ts',
    'meet-private-apps.fixture.ts',
    'meet-phone-layout.fixture.ts',
    'meet-ux-polish.fixture.ts',
    'meet-polls-wide.fixture.ts',
    'meet-activities-wide.fixture.ts',
    'settings-dialog-stability.fixture.ts',
  ],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  webServer: process.env.MEET_ACTIVITIES_FIXTURE_URL
    ? undefined
    : {
        command:
          'bun x --no-install vite --config ../../packages/meet-core/fixtures/meet-activities/vite.config.ts',
        url: 'http://127.0.0.1:5213',
        reuseExistingServer: false,
        timeout: 60_000,
      },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.MEET_ACTIVITIES_FIXTURE_URL ?? 'http://127.0.0.1:5213',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
