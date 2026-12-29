import {
  type Browser,
  expect,
  type Page,
  request as playwrightRequest,
  test,
} from '@playwright/test';
import { TEST_USER } from './helpers/constants';
import {
  assertSafeE2EEnvironment,
  LOCAL_E2E_BASE_URL,
  LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  LOCAL_E2E_SUPABASE_URL,
} from './helpers/environment';
import {
  resetAppRateLimitStateForTests,
  resetDbRateLimits,
} from './helpers/rate-limits';

const SECOND_USER = {
  email: 'user1@tuturuuu.com',
  id: '00000000-0000-0000-0000-000000000002',
} as const;
const ACCOUNTS = '/api/v1/auth/accounts';
const BASE = process.env.BASE_URL ?? LOCAL_E2E_BASE_URL;
const PROVIDER = process.env.NEXT_PUBLIC_SUPABASE_URL ?? LOCAL_E2E_SUPABASE_URL;

type Tokens = { access_token: string; refresh_token: string };

/** The answer names the account, or the status that refused it. */
async function currentAccount(page: Page): Promise<string | number> {
  const response = await page.request.get('/api/v1/users/me/profile');
  return response.ok() ? (await response.json()).id : response.status();
}

async function signIn(page: Page, user: { email: string; id: string }) {
  await resetAppRateLimitStateForTests(page.request, {
    completeOnboarding: true,
    email: user.email,
  });
  await expect.poll(() => currentAccount(page)).toBe(user.id);
}

async function change(page: Page, method: 'DELETE' | 'POST', path: string) {
  const response = await page.request.fetch(`${ACCOUNTS}${path}`, {
    data: {},
    headers: { origin: new URL(BASE).origin },
    method,
  });
  expect(response.status(), path).toBe(200);
  expect(await response.json()).not.toHaveProperty('revocationUnconfirmed');
}

async function readTokens(page: Page): Promise<Tokens> {
  const raw = (await page.context().cookies(BASE))
    .filter(({ name }) => /^sb-.*-auth-token(?:\.\d+)?$/u.test(name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map(({ value }) => decodeURIComponent(value))
    .join('');
  const { access_token, refresh_token } = JSON.parse(
    raw.startsWith('base64-')
      ? Buffer.from(raw.slice(7), 'base64url').toString()
      : raw
  ) as Tokens;
  // An empty token would be refused for the wrong reason. A boolean keeps the
  // token out of a failed assertion.
  expect(access_token.length > 20 && refresh_token.length > 5).toBe(true);
  return { access_token, refresh_token };
}

/** What the provider answers when these tokens are used, then renewed. */
async function useTokens({ access_token, refresh_token }: Tokens) {
  const outside = await playwrightRequest.newContext({
    extraHTTPHeaders: { apikey: LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY },
  });
  try {
    const used = await outside.get(`${PROVIDER}/auth/v1/user`, {
      headers: { authorization: `Bearer ${access_token}` },
    });
    const renewed = await outside.post(
      `${PROVIDER}/auth/v1/token?grant_type=refresh_token`,
      { data: { refresh_token } }
    );
    return { renewed: renewed.status(), used: used.status() };
  } finally {
    await outside.dispose();
  }
}

const ENDED = { renewed: 400, used: 403 };
const OPEN = { renewed: 200, used: 200 };

/** Two saved accounts, the second active, and the first on another device. */
async function openSessions(page: Page, browser: Browser) {
  await signIn(page, TEST_USER);
  await change(page, 'POST', '/current');
  const first = await readTokens(page);
  await signIn(page, SECOND_USER);
  await change(page, 'POST', '/current');
  const second = await readTokens(page);
  const context = await browser.newContext({
    baseURL: BASE,
    ignoreHTTPSErrors: true,
  });
  const device = await context.newPage();
  await signIn(device, TEST_USER);
  return { device, first, second };
}

async function expectDeviceSignedIn(device: Page) {
  expect(await currentAccount(device)).toBe(TEST_USER.id);
  // The same check on an open session, so a refusal above means something.
  expect(await useTokens(await readTokens(device))).toEqual(OPEN);
  await device.context().close();
}

test.describe('Sessions end at the provider', () => {
  test.beforeEach(async () => {
    assertSafeE2EEnvironment();
    await resetDbRateLimits();
  });

  test('@smoke signing out of one account ends only its session', async ({
    browser,
    page,
  }) => {
    const { device, second } = await openSessions(page, browser);
    await change(page, 'POST', '/logout');
    expect(await currentAccount(page)).toBe(TEST_USER.id);
    expect(await useTokens(second)).toEqual(ENDED);
    await expectDeviceSignedIn(device);
  });

  test('@smoke removing a saved account ends its session', async ({
    browser,
    page,
  }) => {
    const { device, first } = await openSessions(page, browser);
    await change(page, 'DELETE', `/${TEST_USER.id}`);
    expect(await currentAccount(page)).toBe(SECOND_USER.id);
    expect(await useTokens(first)).toEqual(ENDED);
    await expectDeviceSignedIn(device);
  });

  test('@smoke signing out of all accounts ends every session here', async ({
    browser,
    page,
  }) => {
    const { device, first, second } = await openSessions(page, browser);
    await change(page, 'POST', '/logout-all');
    expect(await currentAccount(page)).toBe(401);
    expect(await useTokens(first)).toEqual(ENDED);
    expect(await useTokens(second)).toEqual(ENDED);
    await expectDeviceSignedIn(device);
  });
});
