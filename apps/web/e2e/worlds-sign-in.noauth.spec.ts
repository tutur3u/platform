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
  action: 'current' | 'switch',
  accountId?: string
) {
  const success = await page.evaluate(
    async ({ action, accountId }) => {
      const response = await fetch('/api/v1/auth/accounts/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          accountId ? { accountId } : { route: '/en/personal/tasks' }
        ),
        redirect: 'error',
      });
      return response.ok && (await response.json()).success === true;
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

async function join(page: Page) {
  await page.getByRole('button', { name: 'Join room', exact: true }).click();
}

async function joined(page: Page, accountId: string) {
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/worlds/explore');
  expect(await status(page)).toBe(204);
  const cookies = (await page.context().cookies(hall)).filter(
    (c) => c.name === session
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
  return cookie;
}

test('interactive MFA returns to the hall and an account switch revokes the prior admission', async ({
  page,
  browserName,
}) => {
  test.skip(
    process.env.WORLDS_QA_ISOLATED !== '1',
    'Requires the isolated apex gateway and two disposable QA accounts'
  );
  assertSafeE2EEnvironment();
  expect(browserName).toBe('chromium');
  const a = account('A');
  const b = account('B');
  expect(a.email !== b.email).toBe(true);
  const commit = required('SOURCE_SHA');
  expect(/^[a-f0-9]{40}$/.test(commit)).toBe(true);

  const stamp = await page.goto(origin + '/worlds/api/build-info');
  const address = await stamp?.serverAddr();
  if (!stamp || address?.ipAddress !== '127.0.0.1' || address.port !== 9443)
    throw new Error('Refusing a non-loopback gateway');
  const build = await stamp.json();
  expect(build.appName === 'worlds' && build.commit === commit).toBe(true);

  await page.goto(hall);
  expect(await status(page)).toBe(401);
  await join(page);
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
  const redeemed = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === origin &&
      url.pathname === '/worlds/verify-token' &&
      response.status() === 303
    );
  });
  await Promise.all([
    redeemed,
    challenge.locator('button[type="submit"]').click(),
  ]);
  await expect(page.locator('[data-room-status="joined"]')).toBeVisible();
  const idA = await profile(page, a.email);
  await joined(page, idA);
  await accountAction(page, 'current');

  await page.goto(
    origin + '/en/login?multiAccount=true&returnUrl=%2Fen%2Fpersonal%2Ftasks'
  );
  await password(page, b);
  await page.waitForURL((url) => url.pathname.endsWith('/personal/tasks'));
  const idB = await profile(page, b.email);
  expect(idA !== idB).toBe(true);
  await accountAction(page, 'current');
  await accountAction(page, 'switch', idA);
  await page.goto(hall);
  expect((await profile(page, a.email)) === idA).toBe(true);
  await join(page);
  const stale = await joined(page, idA);

  await accountAction(page, 'switch', idB);
  await expect(page.locator('[data-room-status="idle"]')).toBeVisible();
  expect((await profile(page, b.email)) === idB).toBe(true);
  expect(
    (await page.context().cookies(hall)).some((c) => c.name === session)
  ).toBe(false);
  expect(await status(page)).toBe(401);
  await page.context().addCookies([stale]);
  expect(
    (await page.context().cookies(hall)).some(
      (c) => c.name === session && c.value === stale.value
    )
  ).toBe(true);
  expect(await status(page)).toBe(401);
  const admitted = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const socket = new WebSocket('wss://tuturuuu.com/worlds/api/room');
        socket.onopen = () => {
          resolve(true);
          socket.close();
        };
        socket.onerror = () => resolve(false);
      })
  );
  expect(admitted).toBe(false);
  await page.context().clearCookies({ name: session });
  await page.goto(hall);
  await join(page);
  await joined(page, idB);
});
