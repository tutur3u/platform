import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'meetings-page-geometry.fixture.ts',
    'meet-instant-lobby.fixture.ts',
  ],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices['Desktop Chrome'],
    // A fake microphone and camera, so the pre-join preview captures the same
    // way in every state instead of racing a permission error.
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
    permissions: ['camera', 'microphone'],
    baseURL: process.env.MEETINGS_PAGE_FIXTURE_URL ?? 'http://127.0.0.1:5211',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Ho_Chi_Minh',
    trace: 'retain-on-failure',
  },
});
