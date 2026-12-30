import {
  type APIRequestContext,
  expect,
  type Page,
  request as playwrightRequest,
  test,
} from '@playwright/test';
import { openPasswordStage } from './helpers/auth';
import { DASHBOARD_URL, DEFAULT_LOCALE, TEST_USER } from './helpers/constants';
import { assertSafeE2EEnvironment } from './helpers/environment';
import {
  e2eClientHeaders,
  e2eClientIpForTest,
  resetAppRateLimitStateForTests,
  resetAppRateLimitStateWithNewContextForTests,
  resetDbRateLimits,
  setWebOtpEnabled,
} from './helpers/rate-limits';

const SECOND_USER = {
  email: 'user1@tuturuuu.com',
  id: '00000000-0000-0000-0000-000000000002',
  password: 'password123',
} as const;
const LOGIN_PATH = `/${DEFAULT_LOCALE}/login`;

async function readMultiSessionStore(page: Page) {
  try {
    return await page.evaluate(() =>
      window.localStorage.getItem('tuturuuu_multi_session_store')
    );
  } catch (error) {
    // Account handoff can replace the document after the profile API is ready.
    // Retry only this navigation race; never interpret a failed read as null.
    if (
      error instanceof Error &&
      error.message ===
        'page.evaluate: Execution context was destroyed, most likely because of a navigation'
    ) {
      return { navigationPending: true };
    }
    throw error;
  }
}

function getSupabaseAuthStorageKey(url: string) {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
}

function getExpectedBrowserAuthCookieNames() {
  const urls = [
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:8001',
  ];
  const cookieNames = urls.flatMap((url) => {
    try {
      return [getSupabaseAuthStorageKey(url)];
    } catch {
      return [];
    }
  });

  return [...new Set(cookieNames)];
}

async function expectBrowserReadableAuthCookie(page: Page) {
  const expectedCookieNames = getExpectedBrowserAuthCookieNames();
  let lastAuthCookieNames: string[] = [];

  try {
    await expect
      .poll(
        async () => {
          const cookies = await page.context().cookies();
          lastAuthCookieNames = cookies
            .filter((cookie) => cookie.name.startsWith('sb-'))
            .map(
              (cookie) =>
                `${cookie.name}${cookie.httpOnly ? ' (httpOnly)' : ''} @ ${cookie.domain}${cookie.path}`
            )
            .sort();
          return cookies.some((cookie) =>
            expectedCookieNames.some(
              (expectedCookieName) =>
                cookie.httpOnly !== true &&
                (cookie.name === expectedCookieName ||
                  cookie.name.startsWith(`${expectedCookieName}.`))
            )
          );
        },
        { timeout: 15_000 }
      )
      .toBe(true);
  } catch {
    throw new Error(
      `Expected browser-readable Supabase auth cookie for ${expectedCookieNames.join(', ')}; saw ${
        lastAuthCookieNames.join(', ') || 'no sb-* cookies'
      }`
    );
  }
}

async function expectLoginInput(page: Page) {
  const input = page.getByPlaceholder('Enter your email or username');
  await expect(input).toBeVisible({ timeout: 30_000 });
}

async function waitForLoginSurfaceOrInvalidReturnUrl(page: Page) {
  const emailInput = page.getByPlaceholder('Enter your email or username');
  const clearReturnUrlButton = page.getByRole('button', {
    name: /clear return url/i,
  });

  try {
    await expect(emailInput.or(clearReturnUrlButton).first()).toBeVisible({
      timeout: 30_000,
    });
  } catch {
    throw new Error('Timed out waiting for login form or invalid return URL');
  }

  return (await emailInput.isVisible())
    ? ('login' as const)
    : ('invalid-return-url' as const);
}

async function clearInvalidReturnUrlIfShown(page: Page) {
  let surface = await waitForLoginSurfaceOrInvalidReturnUrl(page);
  const clearReturnUrlButton = page.getByRole('button', {
    name: /clear return url/i,
  });

  // A returnUrl the app rejects shows its warning after the login form
  // renders, so give that warning a bounded chance to appear.
  if (
    surface === 'login' &&
    new URL(page.url()).searchParams.has('returnUrl') &&
    (await clearReturnUrlButton
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(
        () => true,
        () => false
      ))
  ) {
    surface = 'invalid-return-url';
  }

  if (surface === 'invalid-return-url') {
    await clearReturnUrlButton.click();
    await clearReturnUrlButton
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .catch(async () => {
        await page.goto(LOGIN_PATH, { waitUntil: 'domcontentloaded' });
      });
    await expectLoginInput(page);
  }
}

async function loginWithPassword(page: Page, email: string) {
  await page.goto(`/${DEFAULT_LOCALE}/login`, {
    waitUntil: 'domcontentloaded',
  });

  const passwordInput = await openPasswordStage(page, email);
  await passwordInput.clear();
  await passwordInput.fill('password123');
  const signInButton = page.getByRole('button', { name: /sign in/i }).first();
  await expect(signInButton).toBeEnabled({ timeout: 10_000 });

  const loginResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().includes('/api/v1/auth/password-login')
  );
  await signInButton.click();
  const loginResponse = await loginResponsePromise;
  expect(loginResponse.ok()).toBe(true);
  await page.waitForURL((url) => !url.pathname.includes('/login'), {
    timeout: 60_000,
    waitUntil: 'domcontentloaded',
  });
  await expectBrowserReadableAuthCookie(page);
}

async function currentProfile(page: Page) {
  const response = await page
    .context()
    .request.get(new URL('/api/v1/users/me/profile', page.url()).toString());

  if (!response.ok()) {
    throw new Error(`Profile request failed: ${response.status()}`);
  }

  return (await response.json()) as { email?: string; id?: string };
}

async function postAccountMutation<T>(
  page: Page,
  path: string,
  payload?: Record<string, unknown>
) {
  const url = new URL(path, page.url());
  const response = await page.context().request.post(url.toString(), {
    data: payload ?? {},
    headers: { origin: url.origin },
  });

  if (!response.ok()) {
    let diagnosticCode = 'unavailable';
    try {
      const body: unknown = await response.json();
      if (
        body !== null &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        'diagnosticCode' in body &&
        typeof body.diagnosticCode === 'string' &&
        ((body.diagnosticCode.length === 20 &&
          /^AUTH-ACC-SAVE-[0-9a-fA-F]{6}$/.test(body.diagnosticCode)) ||
          (body.diagnosticCode.length === 22 &&
            /^AUTH-ACC-SWITCH-[0-9a-fA-F]{6}$/.test(body.diagnosticCode)))
      ) {
        diagnosticCode = body.diagnosticCode;
      }
    } catch {
      // Failed responses may not contain JSON; keep the fixed safe marker.
    }
    throw new Error(
      `Account mutation failed: ${response.status()} (diagnosticCode: ${diagnosticCode})`
    );
  }

  return (await response.json()) as T;
}

async function switchAccount(page: Page, accountId: string) {
  const currentUrl = new URL(page.url());
  const response = await postAccountMutation<{
    redirectTo?: string;
    success?: boolean;
  }>(page, '/api/v1/auth/accounts/switch', {
    accountId,
    currentRoute: `${currentUrl.pathname}${currentUrl.search}`,
  });

  expect(response.success).toBe(true);
  await page.goto(response.redirectTo || `/${DEFAULT_LOCALE}/personal/tasks`, {
    waitUntil: 'domcontentloaded',
  });
}

async function saveCurrentAccount(page: Page) {
  const currentUrl = new URL(page.url());
  const response = await postAccountMutation<{ success?: boolean }>(
    page,
    '/api/v1/auth/accounts/current',
    {
      route: `${currentUrl.pathname}${currentUrl.search}`,
    }
  );

  expect(response.success).toBe(true);
}

async function logoutCurrent(page: Page) {
  const response = await postAccountMutation<{
    redirectTo?: string;
    success?: boolean;
  }>(page, '/api/v1/auth/accounts/logout');

  expect(response.success).toBe(true);
  await page.goto(response.redirectTo || `/${DEFAULT_LOCALE}/personal/tasks`, {
    waitUntil: 'domcontentloaded',
  });
}

async function logoutAll(page: Page) {
  const response = await postAccountMutation<{
    redirectTo?: string;
    success?: boolean;
  }>(page, '/api/v1/auth/accounts/logout-all');

  expect(response.success).toBe(true);
  await page.goto(response.redirectTo || LOGIN_PATH, {
    waitUntil: 'domcontentloaded',
  });
}

const ACCOUNTS = '/api/v1/auth/accounts';
const LOGOUT = `${ACCOUNTS}/logout`;
const SWITCH = `${ACCOUNTS}/switch`;
const accountTrigger = (page: Page) =>
  page.locator('button[data-slot="account-trigger"]:visible').first();

async function expectVault(
  page: Page,
  active: string | null,
  stored: string[]
) {
  const response = await page.request.get(ACCOUNTS);
  expect(response.status()).toBe(200);
  const vault: { activeAccountId: string | null; accounts: { id: string }[] } =
    await response.json();
  expect(vault.activeAccountId).toBe(active);
  expect(vault.accounts.map(({ id }) => id).sort()).toEqual(stored.toSorted());
}

/**
 * The last account signed out on the server while this browser kept its old
 * cookies. That session is refused before any route runs, so the list is asked
 * for with the device cookie alone.
 */
async function expectLastAccountEnded(page: Page) {
  const cookies = await page.context().cookies(page.url());
  const read = async (path: string, sent: typeof cookies) => {
    const cookie = sent.map(({ name, value }) => `${name}=${value}`).join('; ');
    const outside = await playwrightRequest.newContext({
      baseURL: new URL(page.url()).origin,
      extraHTTPHeaders: { cookie },
    });
    try {
      const response = await outside.get(path);
      return { status: response.status(), body: await response.json() };
    } finally {
      await outside.dispose();
    }
  };
  expect((await read('/api/v1/users/me/profile', cookies)).status).toBe(401);
  const device = cookies.filter(({ name }) => !name.startsWith('sb-'));
  expect(await read(ACCOUNTS, device)).toEqual({
    status: 200,
    body: { accounts: [], activeAccountId: null },
  });
}

async function openLogoutMenu(page: Page, withSecond: boolean) {
  const users = withSecond ? [SECOND_USER, TEST_USER] : [TEST_USER];
  for (const user of users) {
    await resetAppRateLimitStateForTests(page.request, {
      completeOnboarding: true,
      email: user.email,
      locale: DEFAULT_LOCALE,
    });
    await postAccountMutation(page, `${ACCOUNTS}/current`, {
      route: DASHBOARD_URL,
    });
  }

  const list = page.waitForResponse(
    (response) => new URL(response.url()).pathname === ACCOUNTS && response.ok()
  );
  await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded' });
  await list;
  expect((await currentProfile(page)).id).toBe(TEST_USER.id);
  await expectVault(
    page,
    TEST_USER.id,
    users.map(({ id }) => id)
  );
  const item = page.locator('[data-account-menu]').getByRole('menuitem', {
    name: /^(sign out|log ?out)$/i,
  });
  await expect(async () => {
    if (!(await item.isVisible()))
      await accountTrigger(page).press('Enter', { timeout: 2000 });
    await expect(item).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const calls: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'POST' &&
      [LOGOUT, SWITCH, `${ACCOUNTS}/logout-all`].includes(path)
    ) {
      calls.push(path);
    }
  });
  return { calls, item };
}

async function holdFirstAnswer(page: Page, isolated: APIRequestContext) {
  const held = { started: 0, success: false };
  const release = Promise.withResolvers<void>();
  await page.route(
    `**${LOGOUT}`,
    async (route) => {
      held.started = Date.now();
      const original = route.request();
      // The standalone request fixture has its own cookie jar. Only the server
      // receives the mutation. The browser waits until its own timeout fires.
      const cookie = (await page.context().cookies(original.url()))
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ');
      const response = await isolated.post(original.url(), {
        headers: {
          ...(await original.allHeaders()),
          cookie,
          origin: new URL(original.url()).origin,
        },
        data: original.postDataBuffer() ?? undefined,
        maxRedirects: 0,
      });
      held.success =
        response.status() === 200 && (await response.json()).success === true;
      await release.promise;
      await route.abort('timedout');
    },
    { times: 1 }
  );
  return { held, release: release.resolve };
}

async function browserSession(page: Page) {
  const keys = getExpectedBrowserAuthCookieNames();
  return (await page.context().cookies(page.url()))
    .filter(({ name }) =>
      keys.some((key) => name === key || name.startsWith(`${key}.`))
    )
    .map(({ name, value }) => `${name}=${value}`)
    .sort()
    .join('; ');
}

async function expectSecondAccount(page: Page) {
  for (const reload of [false, true]) {
    if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(accountTrigger(page)).toBeVisible();
    expect((await currentProfile(page)).id).toBe(SECOND_USER.id);
    await expectVault(page, SECOND_USER.id, [SECOND_USER.id]);
  }
}

test.describe('Multi-account server vault', () => {
  test.beforeEach(async ({ page, playwright }, testInfo) => {
    assertSafeE2EEnvironment();
    const clientHeaders = e2eClientHeaders(e2eClientIpForTest(testInfo, 610));

    await page.setExtraHTTPHeaders(clientHeaders);
    await resetDbRateLimits();
    await resetAppRateLimitStateWithNewContextForTests(playwright.request, {
      email: `e2e-multi-account-${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}@tuturuuu.com`,
      headers: clientHeaders,
      locale: DEFAULT_LOCALE,
    });
    await page.context().clearCookies();
    await page.goto(LOGIN_PATH, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
  });

  for (const withSecond of [true, false]) {
    const outcome = withSecond
      ? 'keeps mismatched accounts separate'
      : 'checks the last browser session';
    test(`@smoke retry after a lost menu logout response ${outcome}`, async ({
      page,
      request,
    }) => {
      const { calls, item } = await openLogoutMenu(page, withSecond);
      const saved = withSecond ? SECOND_USER.id : null;
      const expectStored = () =>
        saved
          ? expectVault(page, saved, [saved])
          : expectLastAccountEnded(page);
      const original = await browserSession(page);
      expect(original.length).toBeGreaterThan(0);
      const { held, release } = await holdFirstAnswer(page, request);
      try {
        await item.click();
        await expect(page.getByText('Signing out…').first()).toBeVisible();
        await expect(
          page.getByText('Sign-out didn’t finish. You may still be signed in.')
        ).toBeVisible({ timeout: 16_000 });
        const elapsed = Date.now() - held.started;
        expect(elapsed).toBeGreaterThanOrEqual(9500);
        expect(elapsed).toBeLessThan(16_000);
        expect(held.success).toBe(true);
        expect(calls).toEqual([LOGOUT]);
        // Keep credentials out of assertion failures.
        expect((await browserSession(page)) === original).toBe(true);
        await expectStored();
      } finally {
        release();
      }

      const check = page.getByRole('button', {
        name: 'Check sign-out',
        exact: true,
      });
      const [profile] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            new URL(response.url()).pathname === '/api/v1/users/me/profile'
        ),
        check.click(),
      ]);
      if (withSecond) {
        expect(profile.status()).toBe(200);
        expect((await profile.json()).id === TEST_USER.id).toBe(true);
        await expect(
          page.getByText(
            'The saved account changed. You may still be signed in.'
          )
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Reload page' })
        ).toHaveCount(0);
        await expect(check).toBeVisible();
        expect((await browserSession(page)) === original).toBe(true);
      } else {
        expect(profile.status()).toBe(401);
        await expect(page).toHaveURL(/\/login(?:[?#]|$)/);
        await expect(
          page.getByPlaceholder('Enter your email or username')
        ).toBeVisible();
      }
      await expectStored();
      expect(calls).toEqual([LOGOUT]);
    });
  }

  test('@smoke pressing menu logout twice quickly logs out once and keeps the stored account', async ({
    page,
  }) => {
    const { calls, item } = await openLogoutMenu(page, true);
    await Promise.all([page.waitForEvent('domcontentloaded'), item.dblclick()]);
    await expectSecondAccount(page);
    expect(calls).toEqual([LOGOUT]);
  });

  test('renders login form and drains accidental OAuth callback code from login URL', async ({
    page,
  }) => {
    await page.goto(
      `${LOGIN_PATH}?returnUrl=${encodeURIComponent(`/${DEFAULT_LOCALE}/personal/tasks`)}`,
      {
        waitUntil: 'domcontentloaded',
      }
    );
    await expectLoginInput(page);

    await page.goto(
      `${LOGIN_PATH}?code=e2e-oauth-code&multiAccount=true&returnUrl=${encodeURIComponent(`/${DEFAULT_LOCALE}/personal/tasks`)}`,
      {
        waitUntil: 'domcontentloaded',
      }
    );
    await expect
      .poll(() => new URL(page.url()).searchParams.has('code'), {
        timeout: 30_000,
      })
      .toBe(false);
    await clearInvalidReturnUrlIfShown(page);
    await expectLoginInput(page);
  });

  test('adds, switches, and logs out multiple accounts without localStorage sessions', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const previousOtpState = await setWebOtpEnabled(false);

    try {
      await loginWithPassword(page, TEST_USER.email);
      await expect
        .poll(async () => (await currentProfile(page)).id)
        .toBe(TEST_USER.id);

      await saveCurrentAccount(page);

      await page.goto(
        `${LOGIN_PATH}?multiAccount=true&returnUrl=${encodeURIComponent(`/${DEFAULT_LOCALE}/personal/tasks`)}`,
        { waitUntil: 'domcontentloaded' }
      );
      const passwordInput = await openPasswordStage(page, SECOND_USER.email);
      await passwordInput.clear();
      await passwordInput.fill(SECOND_USER.password);
      const signInButton = page
        .getByRole('button', { name: /sign in/i })
        .first();
      await expect(signInButton).toBeEnabled({ timeout: 10_000 });
      const loginResponsePromise = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes('/api/v1/auth/password-login')
      );
      await signInButton.click();
      const loginResponse = await loginResponsePromise;
      expect(loginResponse.ok()).toBe(true);

      await page.waitForURL(
        (url) =>
          !url.pathname.includes('/login') &&
          !url.pathname.includes('/add-account'),
        { timeout: 60_000, waitUntil: 'domcontentloaded' }
      );
      await expectBrowserReadableAuthCookie(page);
      await expect
        .poll(async () => (await currentProfile(page)).id)
        .toBe(SECOND_USER.id);

      await expect.poll(() => readMultiSessionStore(page)).toBe(null);

      await switchAccount(page, TEST_USER.id);
      await expect
        .poll(async () => (await currentProfile(page)).id)
        .toBe(TEST_USER.id);

      await logoutCurrent(page);
      await expect
        .poll(async () => (await currentProfile(page)).id)
        .toBe(SECOND_USER.id);

      await logoutAll(page);
      await expectLoginInput(page);
    } finally {
      if (previousOtpState !== null) {
        await setWebOtpEnabled(previousOtpState);
      }
    }
  });

  test('shows a safe diagnostic code when account switch fails from login confirmation', async ({
    page,
  }) => {
    const returnUrl =
      'https://external-e2e.example/verify-token?nextUrl=/onboarding';
    const storedAccountId = '00000000-0000-0000-0000-000000000099';
    const previousOtpState = await setWebOtpEnabled(false);

    await page.route('**/api/v1/auth/cross-app-return', (route) =>
      route.fulfill({
        body: JSON.stringify({
          appName: 'Learn',
          targetApp: 'learn',
        }),
        contentType: 'application/json',
        status: 200,
      })
    );
    await page.route('**/api/v1/users/me/profile', (route) =>
      route.fulfill({
        body: JSON.stringify({
          avatar_url: null,
          display_name: 'E2E User',
          email: TEST_USER.email,
          full_name: 'E2E User',
          id: TEST_USER.id,
        }),
        contentType: 'application/json',
        status: 200,
      })
    );
    await page.route('**/api/v1/auth/accounts', (route) =>
      route.fulfill({
        body: JSON.stringify({
          accounts: [
            {
              email: TEST_USER.email,
              id: TEST_USER.id,
              metadata: {
                addedAt: Date.now(),
                avatarUrl: null,
                displayName: 'E2E User',
                lastActiveAt: Date.now(),
                lastRoute: `/${DEFAULT_LOCALE}/personal/tasks`,
                lastWorkspaceId: 'personal',
              },
            },
            {
              email: 'stored-account@tuturuuu.com',
              id: storedAccountId,
              metadata: {
                addedAt: Date.now(),
                avatarUrl: null,
                displayName: 'Stored Account',
                lastActiveAt: Date.now(),
                lastRoute: `/${DEFAULT_LOCALE}/personal/tasks`,
                lastWorkspaceId: 'personal',
              },
            },
          ],
          activeAccountId: TEST_USER.id,
        }),
        contentType: 'application/json',
        status: 200,
      })
    );
    await page.route('**/api/v1/auth/accounts/switch', (route) =>
      route.fulfill({
        body: JSON.stringify({
          accounts: [],
          activeAccountId: TEST_USER.id,
          diagnosticCode: 'AUTH-ACC-SWITCH-E2E',
          error: 'Account not found',
          success: false,
        }),
        contentType: 'application/json',
        status: 410,
      })
    );

    try {
      await loginWithPassword(page, TEST_USER.email);

      await page.goto(
        `${LOGIN_PATH}?returnUrl=${encodeURIComponent(returnUrl)}`,
        {
          waitUntil: 'domcontentloaded',
        }
      );

      await expect(
        page.getByRole('button', { name: /continue to learn/i })
      ).toBeVisible({ timeout: 30_000 });

      await page.getByRole('button', { name: /stored account/i }).click();

      await expect(page.getByText('AUTH-ACC-SWITCH-E2E')).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      if (previousOtpState !== null) {
        await setWebOtpEnabled(previousOtpState);
      }
    }
  });
});
