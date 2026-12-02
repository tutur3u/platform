import { defineConfig, devices } from '@playwright/test';

// Live journeys against a deployed Meet; see e2e/meet-short-link.live.ts for
// the environment it reads. Nothing here starts a server.
export default defineConfig({
  testDir: './e2e',
  testMatch: 'meet-short-link.live.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  use: {
    ...devices['Desktop Chrome'],
    // Storage states carry session cookies; keep traces and video off.
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
    permissions: ['camera', 'microphone'],
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
  },
});
