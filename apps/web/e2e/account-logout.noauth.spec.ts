import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { DASHBOARD_URL, TEST_USER } from './helpers/constants';
import { assertSafeE2EEnvironment } from './helpers/environment';
import { resetAppRateLimitStateForTests } from './helpers/rate-limits';

const accounts = '/api/v1/auth/accounts';
const profile = '/api/v1/users/me/profile';
const logout = `${accounts}/logout-all`;
const label = 'Log out of all accounts';
const second = 'user1@tuturuuu.com';

test.beforeEach(() => {
  assertSafeE2EEnvironment();
});

/** Signs in and saves the account in this browser, on top of earlier ones. */
async function signIn(page: Page, email: string, origin: string) {
  await resetAppRateLimitStateForTests(page.request, {
    email,
    completeOnboarding: true,
  });
  const saved = await page.request.post(`${accounts}/current`, {
    data: { route: DASHBOARD_URL },
    headers: { origin },
  });
  expect(saved.ok()).toBe(true);
}

async function savedAccounts(page: Page) {
  const response = await page.request.get(accounts);
  expect(response.status()).toBe(200);
  return ((await response.json()).accounts ?? []).length as number;
}

async function openDialog(page: Page) {
  await page.goto(`${DASHBOARD_URL}?settingsDialog=open&settingsTab=accounts`);
  await page.getByRole('button', { name: label, exact: true }).click();
  return page.getByRole('alertdialog');
}

/** No request, saved account or later page load brings anyone back. */
async function expectSignedOut(page: Page, context: BrowserContext) {
  await expect(page).toHaveURL(/\/login(?:[/?#]|$)/u);
  expect((await page.request.get(profile)).status()).toBe(401);
  expect(await savedAccounts(page)).toBe(0);
  const later = await context.newPage();
  await later.goto(DASHBOARD_URL);
  await expect(later).toHaveURL(/\/login(?:[/?#]|$)/u);
  expect((await later.request.get(profile)).status()).toBe(401);
  await later.close();
}

for (const several of [false, true]) {
  test(`@smoke logout all ends ${
    several ? 'every saved account' : 'the only account'
  } from the settings`, async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page, TEST_USER.email, origin);
    if (several) await signIn(page, second, origin);
    expect(await savedAccounts(page)).toBe(several ? 2 : 1);
    const dialog = await openDialog(page);
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await expectSignedOut(page, context);
  });
}

test('@smoke a failed logout keeps the accounts and the retry ends them', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await signIn(page, TEST_USER.email, origin);
  await signIn(page, second, origin);
  const dialog = await openDialog(page);
  let attempts = 0;
  await page.route(`**${logout}`, async (route) => {
    attempts += 1;
    if (attempts > 1) return route.continue();
    return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
  });
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(await savedAccounts(page)).toBe(2);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  expect(attempts).toBe(1);
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expectSignedOut(page, context);
  expect(attempts).toBe(2);
});

test('@smoke a second open window loses access with the first', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await signIn(page, TEST_USER.email, origin);
  const other = await context.newPage();
  await other.goto(DASHBOARD_URL);
  const read = () =>
    other.evaluate(
      (path) => fetch(path, { cache: 'no-store' }).then(({ status }) => status),
      profile
    );
  expect(await read()).toBe(200);
  const dialog = await openDialog(page);
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(page).toHaveURL(/\/login(?:[/?#]|$)/u);
  // The open page asks again by itself, then the person reloads it.
  expect(await read()).toBe(401);
  await other.reload();
  await expect(other).toHaveURL(/\/login(?:[/?#]|$)/u);
  await expectSignedOut(page, context);
});
