import { createHmac } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { QA_TEST_ADDRESS } from '@tuturuuu/utils/qa-test-account';
import { openPasswordStage } from './helpers/auth';
import { assertSafeE2EEnvironment } from './helpers/environment';

// The isolated TLS gateway serves Web and Worlds at their real browser origin.
// Its own Worker subrequests must also resolve to the isolated Web fixture.
// Both disposable accounts are onboarded, with authenticator MFA enabled on A.
const origin = 'https://tuturuuu.com';
const hall = origin + '/worlds/explore?lang=en';
const session = '__Secure-worlds_session';
const marker = '__Secure-worlds_join';
const pending = '__Secure-worlds_login_state';

test.use({
  trace: 'off',
  screenshot: 'off',
  video: 'off',
  serviceWorkers: 'block',
  launchOptions: {
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP tuturuuu.com 127.0.0.1:9443, MAP * ~NOTFOUND',
    ],
  },
});
test.describe.configure({ retries: 0 });

function required(key: string) {
  const value = process.env['WORLDS_QA_' + key];
  if (!value) throw new Error('Missing Worlds QA setting ' + key);
  return value;
}

function account(label: 'A' | 'B') {
  const email = required(label + '_EMAIL');
  if (!QA_TEST_ADDRESS.test(email)) throw new Error('Expected a QA account');
  return { email, password: required(label + '_PASSWORD') };
}

// The isolated fixture supplies the enrolled key as base64, never via a URL.
function authenticatorCode() {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac(
    'sha1',
    Buffer.from(required('A_TOTP_BASE64'), 'base64')
  )
    .update(counter)
    .digest();
  const offset = digest.readUInt8(digest.length - 1) & 15;
  return String(
    (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  ).padStart(6, '0');
}

async function password(page: Page, user: ReturnType<typeof account>) {
  const field = await openPasswordStage(page, user.email);
  expect(new URL(page.url()).origin === origin).toBe(true);
  await field.fill(user.password).catch(() => {
    throw new Error('Password field rejected the QA credential');
  });
  await page
    .getByRole('button', { name: /sign in/i })
    .first()
    .click();
}

async function profile(page: Page, email: string) {
  const user = await page.evaluate(async () => {
    const res = await fetch('/api/v1/users/me/profile', {
      cache: 'no-store',
      redirect: 'error',
    });
    if (!res.ok) throw new Error('Missing Web profile');
    const { id, email } = await res.json();
    return { id, email };
  });
  expect(user.email === email && typeof user.id === 'string' && !!user.id).toBe(
    true
  );
  return user.id as string;
}

async function accountAction(
  page: Page,
  action: 'current' | 'switch' | 'logout' | 'logout-all' | 'remove' | 'browser',
  accountId?: string
) {
  const success = await page.evaluate(
    async ({ action, accountId }) => {
      if ((action === 'remove' || action === 'switch') && !accountId)
        return false;
      const path =
        action === 'browser'
          ? '/api/auth/logout'
          : '/api/v1/auth/accounts/' +
            (action === 'remove'
              ? encodeURIComponent(accountId ?? '')
              : action);
      const response = await fetch(path, {
        method: action === 'remove' ? 'DELETE' : 'POST',
        headers:
          action === 'browser'
            ? undefined
            : { 'Content-Type': 'application/json' },
        body:
          action === 'switch'
            ? JSON.stringify({ accountId })
            : action === 'current'
              ? JSON.stringify({ route: '/en/personal/tasks' })
              : undefined,
        redirect: 'error',
      });
      if (!response.ok) return false;
      const result = await response.json();
      if (result.success !== true) return false;
      if (action === 'current' || action === 'switch')
        return result.activeAccountId === accountId;
      if (action === 'remove')
        return (
          result.activeAccountId !== accountId &&
          result.accounts.every(
            (entry: { id: string }) => entry.id !== accountId
          )
        );
      if (action === 'logout-all' || action === 'logout')
        return result.activeAccountId === null && result.accounts.length === 0;
      return true;
    },
    { action, accountId }
  );
  expect(success).toBe(true);
}

async function status(page: Page) {
  return page.evaluate(
    async () =>
      (
        await fetch('/worlds/api/session', {
          cache: 'no-store',
          redirect: 'error',
        })
      ).status
  );
}

async function signIn(page: Page) {
  await page
    .getByRole('link', { name: 'Sign in to Worlds', exact: true })
    .click();
}

async function join(page: Page) {
  await idle(page);
  await page
    .getByRole('button', { name: 'Check account', exact: true })
    .click();
  await page.getByRole('button', { name: /^Join as .\*{3}@/ }).click();
}

async function joined(page: Page, accountId: string) {
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/worlds/explore');
  expect(await status(page)).toBe(200);
  const cookies = (await page.context().cookies(hall)).filter(
    (c) => c.name === session
  );
  const binding = await page.evaluate(
    async () =>
      (await (await fetch('/worlds/api/session', { cache: 'no-store' })).json())
        .binding as string
  );
  const cookie = cookies[0];
  if (
    cookies.length !== 1 ||
    !cookie?.httpOnly ||
    !cookie.secure ||
    cookie.path !== '/worlds'
  )
    throw new Error('Expected a single scoped Worlds session');
  // Room peer IDs are deliberately random. Inspect only the subject of the
  // cookie accepted by the Worker, never persist the cookie or its payload.
  const payload = cookie.value.split('.')[1];
  if (!payload) throw new Error('Missing session claims');
  let claims: { target_app?: string; sub?: string };
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    throw new Error('Invalid Worlds session claims');
  }
  expect(claims.target_app === 'worlds' && claims.sub === accountId).toBe(true);
  return { cookie, binding };
}

async function idle(page: Page) {
  await expect(page.locator('[data-room-status="idle"]')).toBeVisible();
}

// Start a real exchange and stop before leaving Worlds. Cleanup must remove
// the pending verifier as well as the active cookie and generation marker.
async function startPending(page: Page) {
  const started = await page.evaluate(async () => {
    const response = await fetch('/worlds/login?nextUrl=%2Fworlds%2Fexplore', {
      redirect: 'manual',
      cache: 'no-store',
    });
    return response.type === 'opaqueredirect';
  });
  expect(started).toBe(true);
  const cookies = await page.context().cookies(hall);
  for (const name of [session, marker, pending])
    expect(cookies.some((c) => c.name === name && !!c.value)).toBe(true);
}

async function secondTab(page: Page) {
  const other = await page.context().newPage();
  await other.goto(hall);
  await idle(other);
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  return other;
}

async function cleared(page: Page) {
  await idle(page);
  expect(
    (await page.context().cookies(hall)).some((cookie) =>
      [session, marker, pending].includes(cookie.name)
    )
  ).toBe(false);
  expect(await status(page)).toBe(401);
}

async function rejectedReplay(
  page: Page,
  stale: Awaited<ReturnType<typeof joined>>
) {
  await page.context().addCookies([stale.cookie]);
  expect(
    (await page.context().cookies(hall)).some(
      (c) => c.name === session && c.value === stale.cookie.value
    )
  ).toBe(true);
  expect(await status(page)).toBe(401);
  const admitted = await page.evaluate(
    (binding) =>
      new Promise<boolean>((resolve) => {
        const socket = new WebSocket('wss://tuturuuu.com/worlds/api/room', [
          'worlds-v1',
          binding,
        ]);
        socket.onopen = () => {
          resolve(true);
          socket.close();
        };
        socket.onerror = () => resolve(false);
      }),
    stale.binding
  );
  expect(admitted).toBe(false);
  await page.context().clearCookies({ name: session });
}

function redemption(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === origin &&
      url.pathname === '/worlds/verify-token' &&
      response.status() === 303
    );
  });
}

test.beforeEach(async ({ page, browserName }) => {
  test.skip(
    process.env.WORLDS_QA_ISOLATED !== '1',
    'Requires the isolated apex gateway and two disposable QA accounts'
  );
  assertSafeE2EEnvironment();
  expect(browserName).toBe('chromium');
  const commit = required('SOURCE_SHA');
  expect(/^[a-f0-9]{40}$/.test(commit)).toBe(true);

  const stamp = await page.goto(origin + '/worlds/api/build-info');
  const address = await stamp?.serverAddr();
  if (!stamp || address?.ipAddress !== '127.0.0.1' || address.port !== 9443)
    throw new Error('Refusing a non-loopback gateway');
  const build = await stamp.json();
  expect(build.appName === 'worlds' && build.commit === commit).toBe(true);
});

test('MFA, cross-tab switching, browser logout, saved-account return and logout-all', async ({
  page,
}) => {
  const a = account('A');
  const b = account('B');
  expect(a.email !== b.email).toBe(true);
  await page.goto(hall);
  expect(await status(page)).toBe(401);
  await signIn(page);
  await page.waitForURL(
    (url) =>
      url.origin === origin && ['/login', '/en/login'].includes(url.pathname)
  );
  const params = new URL(page.url()).searchParams;
  expect(params.get('code_challenge_method')).toBe('S256');
  const callback = new URL(params.get('returnUrl') ?? '');
  expect(callback.origin + callback.pathname).toBe(
    origin + '/worlds/verify-token'
  );
  await password(page, a);
  const challenge = page.getByTestId('mfa-challenge-step');
  const input = challenge.locator('input[name="totp"]');
  await expect(input).toBeEditable();
  await input.fill(authenticatorCode()).catch(() => {
    throw new Error('Authenticator field rejected the QA code');
  });
  await Promise.all([
    redemption(page),
    challenge.locator('button[type="submit"]').click(),
  ]);
  await join(page);
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  const idA = await profile(page, a.email);
  await joined(page, idA);
  await accountAction(page, 'current', idA);

  const add = new URL('/en/login', origin);
  add.searchParams.set('multiAccount', 'true');
  const destination = new URL('/worlds/verify-token', origin);
  destination.searchParams.set('nextUrl', '/worlds/explore');
  add.searchParams.set('returnUrl', destination.href);
  await page.goto(add.href);
  await password(page, b);
  await page.waitForURL(
    (url) =>
      url.origin === origin &&
      url.pathname === destination.pathname &&
      !url.searchParams.has('token')
  );
  await expect(
    page.getByRole('heading', { name: 'Please start again' })
  ).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(1);
  await Promise.all([
    redemption(page),
    page.getByRole('button', { name: 'Sign in again' }).click(),
  ]);
  await idle(page);
  const idB = await profile(page, b.email);
  expect(idA !== idB).toBe(true);
  await accountAction(page, 'current', idB);
  await accountAction(page, 'switch', idA);
  await page.goto(hall);
  expect((await profile(page, a.email)) === idA).toBe(true);
  await signIn(page);
  await join(page);
  const stale = await joined(page, idA);

  const other = await secondTab(page);
  await startPending(other);
  await accountAction(other, 'switch', idB);
  await Promise.all([cleared(page), idle(other)]);
  expect((await profile(other, b.email)) === idB).toBe(true);
  await other.close();
  await rejectedReplay(page, stale);
  await page.goto(hall);
  await signIn(page);
  await join(page);
  const admissionB = await joined(page, idB);

  // Browser sign-out leaves the other saved account available to the chooser.
  await startPending(page);
  await accountAction(page, 'browser');
  await cleared(page);
  await rejectedReplay(page, admissionB);
  await signIn(page);
  await page.waitForURL(
    (url) =>
      url.origin === origin && ['/login', '/en/login'].includes(url.pathname)
  );
  const choice = page.getByRole('button').filter({ hasText: a.email });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/v1/auth/accounts/switch' &&
        response.request().method() === 'POST' &&
        response.ok()
    ),
    choice.click(),
  ]);
  await page.waitForURL(
    (url) => url.origin === origin && url.pathname === '/worlds/explore'
  );
  await idle(page);
  expect(await status(page)).toBe(200);
  expect((await profile(page, a.email)) === idA).toBe(true);
  await join(page);
  const savedAdmission = await joined(page, idA);
  await startPending(page);
  await accountAction(page, 'logout-all');
  await cleared(page);
  await rejectedReplay(page, savedAdmission);
});

async function enterAsB(page: Page) {
  const b = account('B');
  await page.goto(hall);
  await signIn(page);
  await page.waitForURL(
    (url) =>
      url.origin === origin && ['/login', '/en/login'].includes(url.pathname)
  );
  await password(page, b);
  await join(page);
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  const id = await profile(page, b.email);
  const cookie = await joined(page, id);
  await accountAction(page, 'current', id);
  return { id, cookie };
}

for (const action of ['remove', 'logout'] as const) {
  test(`ending the only active account via ${action} ends hall access`, async ({
    page,
  }) => {
    const { id, cookie } = await enterAsB(page);
    const other = await secondTab(page);
    await startPending(other);
    await accountAction(other, action, id);
    await cleared(page);
    await other.close();
    await rejectedReplay(page, cookie);
  });
}

test('expired Worlds cookies renew through Web and Worlds logout preserves Web', async ({
  page,
}) => {
  const {
    id,
    cookie: { cookie },
  } = await enterAsB(page);
  const generation = (await page.context().cookies(hall)).find(
    (c) => c.name === marker
  );
  if (!generation) throw new Error('Missing hall generation');
  // Shorten only Chromium's storage lifetime. Web and the signed claims are unchanged.
  const expires = Math.floor(Date.now() / 1000) + 3;
  await page
    .context()
    .addCookies([cookie, generation].map((c) => ({ ...c, expires })));
  await cleared(page);
  expect((await profile(page, account('B').email)) === id).toBe(true);
  await Promise.all([redemption(page), signIn(page)]);
  await join(page);
  const { cookie: renewed } = await joined(page, id);
  expect(renewed.value !== cookie.value && renewed.expires > expires).toBe(
    true
  );
  await startPending(page);
  const loggedOut = await page.evaluate(async () => {
    const response = await fetch('/worlds/logout', {
      method: 'POST',
      redirect: 'manual',
    });
    return response.type === 'opaqueredirect';
  });
  expect(loggedOut).toBe(true);
  await cleared(page);
  expect((await profile(page, account('B').email)) === id).toBe(true);
});

// The isolated provider issues a short-lived but otherwise ordinary session.
// Keep the browser off Web while it ages so background refresh cannot hide
// a lost rotation in the Worker's read-only identity check.
test('expired provider session renews only on Web navigation', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const { id } = await enterAsB(page);
  let originalSession: string | undefined;
  async function expiry(expectOriginal = false) {
    const cookies = (await page.context().cookies(origin)).filter((c) =>
      /^(?:__(?:Host|Secure)-)?sb-[A-Za-z0-9-]+-auth-token(?:\.\d+)?$/.test(
        c.name
      )
    );
    const raw = cookies
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
      .map((c) => c.value)
      .join('');
    if (expectOriginal) expect(raw === originalSession).toBe(true);
    originalSession ??= raw;
    try {
      const data = JSON.parse(
        raw.startsWith('base64-')
          ? Buffer.from(raw.slice(7), 'base64url').toString()
          : decodeURIComponent(raw)
      );
      const { exp, sub } = JSON.parse(
        Buffer.from(data.access_token.split('.')[1], 'base64url').toString()
      );
      if (
        sub === id &&
        Number.isSafeInteger(exp) &&
        data.expires_at === exp &&
        typeof data.refresh_token === 'string' &&
        data.refresh_token.length > 0
      ) {
        return Number(exp) * 1000;
      }
    } catch {
      // Never include a cookie in a test diagnostic.
    }
    throw new Error('Expected a provider session for the signed-in QA account');
  }
  const deadline = await expiry();
  const remaining = deadline - Date.now();
  // Start beyond Web's early renewal window, then age the original cookie.
  if (remaining < 420_000 || remaining > 485_000)
    throw new Error('Use an eight-minute isolated provider session');
  await page.goto('about:blank');
  await page.waitForFunction((end) => Date.now() >= end - 300_000, deadline, {
    timeout: remaining - 300_000 + 10_000,
    polling: 1000,
  });
  await page.goto(hall);
  expect(await status(page)).toBe(503);
  expect(Date.now()).toBeLessThan(deadline);
  expect(await expiry(true)).toBe(deadline);
  await page.goto('about:blank');
  await page.waitForFunction((end) => Date.now() > end + 1000, deadline, {
    timeout: 310_000,
    polling: 1000,
  });
  await page.goto(hall);
  // A read-only probe cannot renew the session or conclusively sign it out.
  expect(await status(page)).toBe(503);
  expect(await expiry(true)).toBe(deadline);
  await Promise.all([redemption(page), signIn(page)]);
  await join(page);
  await joined(page, id);
  expect((await expiry()) > deadline).toBe(true);
  expect((await profile(page, account('B').email)) === id).toBe(true);
});
