import { expect, type Locator, type Page } from '@playwright/test';
import {
  AUTH_STATE_PATH,
  DASHBOARD_URL,
  DEFAULT_LOCALE,
  TEST_USER,
} from './constants';
import { resetDbRateLimits, setWebOtpEnabled } from './rate-limits';

/** Mailpit API base URL for retrieving OTP codes in local dev/E2E. */
const MAILPIT_API_URL = 'http://localhost:8004/api/v1';
const DEV_SESSION_URL = '/api/auth/dev-session';
const SUPABASE_AUTH_COOKIE = /^sb-.+-auth-token(?:\.\d+)?$/;

let previousOtpState: boolean | null = null;

/**
 * Fetches the most recent OTP code sent to the given email from Mailpit.
 * Polls until a code is found or the timeout expires.
 */
export async function fetchOtpCodeFromMailpit(
  email: string,
  options: { timeout?: number; pollInterval?: number } = {}
): Promise<string | null> {
  const { timeout = 15_000, pollInterval = 1_000 } = options;
  const seenIds = new Set<string>();
  let code: string | null = null;

  const readNewestUnseenCode = async (): Promise<string | null> => {
    try {
      const response = await fetch(`${MAILPIT_API_URL}/messages`);
      if (!response.ok) return null;

      const data = (await response.json()) as {
        messages: Array<{
          ID: string;
          To: Array<{ Address: string }>;
          Subject: string;
          Created: string;
        }>;
      };

      // Find the most recent auth email to the target address.
      const otpEmails = data.messages
        .filter((m) => m.To.some((a) => a.Address === email))
        .sort(
          (a, b) =>
            new Date(b.Created).getTime() - new Date(a.Created).getTime()
        );

      for (const msg of otpEmails) {
        if (seenIds.has(msg.ID)) continue;
        seenIds.add(msg.ID);

        // Fetch the full message to extract the OTP code
        const msgResponse = await fetch(`${MAILPIT_API_URL}/message/${msg.ID}`);
        if (!msgResponse.ok) continue;

        const msgData = (await msgResponse.json()) as {
          HTML?: string;
          Text?: string;
        };
        const text = `${msgData.Text || ''}\n${msgData.HTML || ''}`;
        const codeMatch = text.match(/\b(\d{6})\b/);
        if (codeMatch?.[1]) {
          return codeMatch[1];
        }
      }
    } catch {
      // Mailpit not available or parse error — keep polling
    }
    return null;
  };

  try {
    await expect
      .poll(
        async () => {
          code = await readNewestUnseenCode();
          return code;
        },
        { intervals: [pollInterval], timeout }
      )
      .not.toBeNull();
  } catch {
    return null;
  }

  return code;
}

export async function clearMailpitMessages(): Promise<void> {
  try {
    await fetch(`${MAILPIT_API_URL}/messages`, {
      method: 'DELETE',
    });
  } catch {
    // Mailpit may be unavailable for tests that do not need email inspection.
  }
}

/**
 * Authenticates via local dev-session and saves browser state.
 *
 * Strategy:
 *  1. Reset auth rate limits
 *  2. Navigate to a same-origin page and POST to dev-session from browser fetch
 *  3. Verify both browser-readable and server-readable session state
 *  4. Fall back to the password form if dev-session is unavailable
 *  5. Save storageState so subsequent tests skip login entirely
 *
 * Why browser fetch instead of page.request:
 *  - The dev-session response sets the same Supabase cookies the app reads.
 *  - Chromium handles same-origin Set-Cookie behavior directly.
 *  - Playwright's API request context can reject local TLS or relative Set-Cookie
 *    response URLs before those cookies reach the browser context.
 */
export async function authenticateTestUser(page: Page): Promise<void> {
  await resetDbRateLimits();

  try {
    await authenticateViaDevSession(page);
  } catch {
    await clearAuthStateForPasswordFallback(page);
    previousOtpState = await setWebOtpEnabled(false);

    try {
      await authenticateViaPasswordUi(page);
    } finally {
      if (previousOtpState !== null) {
        await setWebOtpEnabled(previousOtpState);
      }
    }
  }

  await page.context().storageState({ path: AUTH_STATE_PATH });
}

async function authenticateViaDevSession(page: Page): Promise<void> {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });

  const response = await page.evaluate(
    async ({ email, locale, url }) => {
      const response = await fetch(url, {
        body: JSON.stringify({
          completeOnboarding: true,
          email,
          locale,
        }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });

      return {
        body: await response.text(),
        ok: response.ok,
        status: response.status,
      };
    },
    {
      email: TEST_USER.email,
      locale: DEFAULT_LOCALE,
      url: DEV_SESSION_URL,
    }
  );

  if (!response.ok) {
    throw new Error(
      `Dev session failed with status ${response.status}: ${response.body}`
    );
  }
  await verifyAuthenticatedSession(page);
}

async function clearAuthStateForPasswordFallback(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page
    .evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    })
    .catch(() => undefined);
}

async function authenticateViaPasswordUi(page: Page): Promise<void> {
  await page.goto('/login', {
    waitUntil: 'domcontentloaded',
  });

  const passwordInput = await openPasswordStage(page, TEST_USER.email);
  await passwordInput.clear();
  await passwordInput.fill(TEST_USER.password);

  const signInButton = page.getByRole('button', { name: /sign in/i }).first();
  await expect(signInButton).toBeEnabled({ timeout: 10_000 });
  await signInButton.click();

  await verifyAuthenticatedSession(page);
}

async function verifyAuthenticatedSession(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      try {
        const response = await fetch('/api/v1/users/me/profile', {
          cache: 'no-store',
        });
        if (!response.ok) return false;
        const data = await response.json();
        return Boolean(data?.id);
      } catch {
        return false;
      }
    },
    { timeout: 60_000 }
  );

  // Force one server-rendered navigation so setup only succeeds when a
  // server-readable session cookie exists, not just a client-side auth state.
  await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(
    (url) =>
      !url.pathname.includes('/login') && !url.pathname.includes('/auth'),
    { timeout: 60_000, waitUntil: 'domcontentloaded' }
  );

  // The storage state saved by setup must carry the Supabase session cookie
  // (possibly chunked as `.0`, `.1`, ...) that the redirects above set.
  await expect
    .poll(
      async () =>
        (await page.context().cookies()).some((cookie) =>
          SUPABASE_AUTH_COOKIE.test(cookie.name)
        ),
      { timeout: 15_000 }
    )
    .toBe(true);
}

/**
 * Returns the current OTP settings for the web client.
 * Returns { otpEnabled: boolean } or null if the request fails.
 */
export async function fetchOtpSettings(
  page: Page
): Promise<{ otpEnabled: boolean } | null> {
  const response = await page.request.get(
    '/api/v1/auth/otp/settings?client=web'
  );
  if (!response.ok()) {
    return null;
  }
  return await response.json();
}

export async function openPasswordStage(
  page: Page,
  email: string
): Promise<Locator> {
  const emailInput = page
    .getByPlaceholder('Enter your email or username')
    .first();
  await emailInput.waitFor({ state: 'visible', timeout: 60_000 });

  const passwordInput = page.getByPlaceholder('Enter your password');
  if (!(await passwordInput.isVisible())) {
    const continueButton = page
      .locator('form button[type="submit"]')
      .filter({ hasText: /continue/i })
      .first();
    await continueButton.waitFor({ state: 'visible', timeout: 30_000 });

    // The login shell can become visible before React hydrates. Filling during
    // that window succeeds at the DOM level, then hydration resets the
    // controlled input to an empty value. The form's fieldset stays disabled
    // until hydration, so fill only once the input is enabled, and retry the
    // user action until the value and submit state hold.
    await expect(async () => {
      await expect(emailInput).toBeEnabled();
      await emailInput.fill(email);
      await expect(emailInput).toHaveValue(email);
      await expect(continueButton).toBeEnabled();
    }).toPass({ timeout: 60_000 });
    await continueButton.click();

    // The identify step also offers "Use password instead" when OTP is
    // enabled, so wait for it to leave before choosing the next stage.
    await expect(continueButton).toBeHidden({ timeout: 30_000 });

    // If OTP is enabled, the form transitions to an OTP entry stage.
    // Click "Use password instead" to fall back to password authentication.
    const usePasswordInstead = page.getByRole('button', {
      name: /use password instead/i,
    });
    await expect(passwordInput.or(usePasswordInstead).first()).toBeVisible({
      timeout: 30_000,
    });

    if (await usePasswordInstead.isVisible()) {
      await usePasswordInstead.click();
    }
  }

  await passwordInput.waitFor({ state: 'visible', timeout: 30_000 });

  await expect(
    page.locator('input[readonly][aria-readonly="true"]').first()
  ).toHaveValue(email, {
    timeout: 10_000,
  });

  return passwordInput;
}

export function getOtpCodeInput(page: Page): Locator {
  return page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: /verify/i }) })
    .getByRole('textbox')
    .first();
}

/**
 * Complete the OTP stage by entering the code from Mailpit.
 * Call this after clicking "Continue with email" when OTP is enabled,
 * if you want to authenticate through the OTP path instead of falling
 * back to password.
 */
export async function completeOtpStage(
  page: Page,
  email: string
): Promise<void> {
  const otpCode = await fetchOtpCodeFromMailpit(email);
  if (!otpCode) {
    throw new Error(`Failed to retrieve OTP code for ${email} from Mailpit`);
  }

  const otpInput = getOtpCodeInput(page);
  await otpInput.waitFor({ state: 'visible', timeout: 10_000 });
  await otpInput.fill(otpCode);

  const verificationResponse = page.waitForResponse((response) => {
    return (
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1/auth/otp/verify'
    );
  });

  // Submit the OTP form.
  const verifyButton = page.getByRole('button', { name: /verify|submit/i });
  await verifyButton.waitFor({ state: 'visible', timeout: 10_000 });
  await verifyButton.click();

  const response = await verificationResponse;
  if (!response.ok()) {
    throw new Error(
      `OTP verification failed for ${email} (${response.status()}): ${await response.text()}`
    );
  }
}
