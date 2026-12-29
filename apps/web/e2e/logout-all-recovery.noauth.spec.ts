import { expect, test, type Page } from '@playwright/test';
import { createAppSessionTokenPair } from '@tuturuuu/auth/app-session';
import { DASHBOARD_URL, TEST_USER } from './helpers/constants';
import {
  assertSafeE2EEnvironment,
  LOCAL_E2E_APP_COORDINATION_SECRET,
} from './helpers/environment';
import { resetAppRateLimitStateForTests } from './helpers/rate-limits';

const accounts = '/api/v1/auth/accounts';
const profile = '/api/v1/users/me/profile';
const logout = accounts + '/logout-all';

test.beforeEach(() => {
  assertSafeE2EEnvironment();
});

async function signIn(page: Page, email: string, origin: string) {
  await resetAppRateLimitStateForTests(page.request, {
    email,
    completeOnboarding: true,
  });
  const saved = await page.request.post(accounts + '/current', {
    data: { route: DASHBOARD_URL },
    headers: { origin },
  });
  expect(saved.ok()).toBe(true);
}

for (const mixed of [false, true]) {
  test(
    'logout all clears app credentials ' +
      (mixed ? 'with a saved account' : 'alone'),
    async ({ page, baseURL }) => {
      const origin = new URL(baseURL!).origin;
      if (mixed) await signIn(page, TEST_USER.email, origin);
      const pair = createAppSessionTokenPair(
        {
          email: TEST_USER.email,
          originApp: 'web',
          targetApp: 'nova',
          userId: TEST_USER.id,
        },
        {
          secret:
            process.env.TUTURUUU_APP_COORDINATION_SECRET ??
            LOCAL_E2E_APP_COORDINATION_SECRET,
        }
      );
      await page.context().addCookies([
        {
          name: 'tuturuuu_app_session',
          value: pair.access.token,
          url: origin,
          httpOnly: true,
        },
        {
          name: 'tuturuuu_app_session_refresh',
          value: pair.refresh.token,
          url: origin,
          httpOnly: true,
        },
      ]);
      expect((await page.request.get(profile)).status()).toBe(200);
      const response = await page.request.post(logout, {
        headers: { origin },
        data: {},
      });
      expect(response.status()).toBe(200);
      expect(
        (await page.context().cookies(origin)).some((c) =>
          c.name.startsWith('tuturuuu_app_session')
        )
      ).toBe(false);
      expect((await page.request.get(profile)).status()).toBe(401);
    }
  );
}

test('retry after another tab signs in requires fresh confirmation', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await signIn(page, TEST_USER.email, origin);
  await page.goto(DASHBOARD_URL + '?settingsDialog=open&settingsTab=accounts');
  const label = 'Log out of all accounts';
  await page.getByRole('button', { name: label, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  const delayed = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route('**' + logout, async (route) => {
    attempts++;
    started.resolve();
    await delayed.promise;
    await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
  });
  const sibling = await page.context().newPage();
  try {
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await started.promise;
    await signIn(sibling, 'user1@tuturuuu.com', origin);
  } finally {
    delayed.resolve();
    await sibling.close();
  }
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(
    dialog.getByRole('button', { name: label, exact: true })
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(attempts).toBe(1);
  const saved = await page.request.get(accounts);
  expect(saved.status()).toBe(200);
  expect(
    (await saved.json()).activeAccountId ===
      '00000000-0000-0000-0000-000000000002'
  ).toBe(true);
});
