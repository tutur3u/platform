// Provider sign-in: what is sent, and what each answer does. Synthetic only.
import { PROVIDER_LOGIN_PATH } from '../src/auth/auth-service';
import type { IdentityAnswer } from '../src/auth/provider-identity';
import { type FakeResponse, json } from './fakes';
import {
  expectClosed,
  factors,
  failure,
  nonce,
  refusal,
  setup,
  token,
  until,
} from './provider-login-fixtures';
import { jwt } from './session-fixtures';

describe('request', () => {
  test('Google sends the token, the raw nonce and the language', async () => {
    const t = setup();
    expect(await t.auth.providerLogin('google')).toEqual({ status: 'ok' });
    expect(t.sent.map(({ path }) => path)).toEqual([PROVIDER_LOGIN_PATH]);
    expect(t.bodies()).toEqual([
      {
        provider: 'google',
        idToken: jwt({ iss: 'https://accounts.google.com' }),
        nonce,
        locale: 'vi',
      },
    ]);
    const { init } = t.sent[0]!;
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    // The server takes these for a browser and refuses the request.
    const names = [...new Headers(init.headers).keys()];
    expect(names.sort()).toEqual(['accept', 'cache-control', 'content-type']);
    expect(t.auth.currentUser?.id).toBe('user-1');
  });

  test('Google’s access token goes along only when the ID token needs it', async () => {
    const t = setup();
    t.identity.next = token({ accessToken: 'access' });
    await t.auth.providerLogin('google');
    expect(t.bodies()[0]).not.toHaveProperty('accessToken');

    const bound = setup();
    const idToken = jwt({ at_hash: 'synthetic' });
    bound.identity.next = token({ idToken, accessToken: 'access' });
    await bound.auth.providerLogin('google');
    expect(bound.bodies()[0]).toMatchObject({ idToken, accessToken: 'access' });
  });

  test('Apple sends the name of a first sign-in', async () => {
    const t = setup();
    t.identity.next = token({ fullName: 'Synthetic Person' });
    await t.auth.providerLogin('apple');
    expect(t.bodies()[0]).toMatchObject({
      provider: 'apple',
      fullName: 'Synthetic Person',
    });
  });

  test('nothing of the provider is stored on the phone', async () => {
    const t = setup();
    const idToken = jwt({ at_hash: 'synthetic' });
    t.identity.next = token({ idToken, accessToken: 'provider-access' });
    await t.auth.providerLogin('google');
    const device = JSON.stringify([...t.items]);
    expect(device).toContain('refresh-1');
    for (const value of [nonce, idToken, 'provider-access'])
      expect(device).not.toContain(value);
  });
});

describe('answers', () => {
  test('a sign-in without the mobile client credential is complete', async () => {
    const t = setup();
    const { session } = JSON.parse(t.answers.provider().body);
    t.answers.provider = () => json({ success: true, session });
    expect((await t.auth.providerLogin('google')).status).toBe('ok');
  });

  test.each<[string, FakeResponse, string]>([
    [
      'a refused token',
      refusal('PROVIDER_TOKEN_REJECTED', 401),
      'providerRejected',
    ],
    [
      'no access token',
      refusal('ACCESS_TOKEN_REQUIRED', 400),
      'providerRejected',
    ],
    ['a refused body', refusal('INVALID_REQUEST', 400), 'providerRejected'],
    [
      'switched off',
      refusal('PROVIDER_LOGIN_DISABLED', 403),
      'providerDisabled',
    ],
    ['no endpoint', { status: 404, body: '<html></html>' }, 'providerDisabled'],
    [
      'a browser',
      refusal('MOBILE_SESSION_BROWSER_REFUSED', 403),
      'providerRefused',
    ],
    ['a blocked phone', refusal('REQUEST_BLOCKED', 403), 'providerRefused'],
    [
      'the abuse check',
      {
        ...refusal('ABUSE_CHALLENGE_REQUIRED', 403),
        headers: { 'x-abuse-challenge': 'turnstile' },
      },
      'providerRefused',
    ],
    ['another refusal', { status: 403, body: '' }, 'providerRefused'],
    [
      'a short outage',
      refusal('PROVIDER_LOGIN_UNAVAILABLE', 503),
      'providerBusy',
    ],
    ['a server error', refusal('PROVIDER_LOGIN_FAILED', 500), 'unknown'],
    ['a gateway error', { status: 502, body: '<html></html>' }, 'unknown'],
    ['a success without a session', json({ success: true }), 'unknown'],
    ['a success that is not JSON', { status: 200, body: 'ok' }, 'unknown'],
  ])('%s opens nothing', async (_name, answer, expected) => {
    const t = setup();
    t.answers.provider = () => answer;
    expect(failure(await t.auth.providerLogin('google'))).toBe(expected);
    expectClosed(t);
    expect(t.requests).toEqual([]);
  });

  test('the text of an error never decides', async () => {
    const t = setup();
    t.answers.provider = () =>
      json({ error: 'captcha turnstile PROVIDER_LOGIN_DISABLED' }, 400);
    expect(failure(await t.auth.providerLogin('google'))).toBe('unknown');
  });

  test.each<[string, FakeResponse, number | undefined]>([
    ['the endpoint', refusal('RATE_LIMITED', 429, { retryAfter: 42 }), 42],
    [
      'the limit in front of it',
      {
        ...json({ error: 'Too Many Requests', message: 'synthetic' }, 429),
        headers: { 'retry-after': '30' },
      },
      30,
    ],
  ])('%s says how long to wait', async (_name, answer, retryAfter) => {
    const t = setup();
    t.answers.provider = () => answer;
    expect(await t.auth.providerLogin('google')).toEqual({
      status: 'failed',
      failure: 'rateLimited',
      retryAfter,
    });
  });

  test('no connection to the server is offline', async () => {
    const t = setup();
    t.answers.provider = () => {
      throw new TypeError('Network request failed');
    };
    expect(failure(await t.auth.providerLogin('google'))).toBe('offline');
    expectClosed(t);
  });

  test.each<[IdentityAnswer, string]>([
    [{ outcome: 'cancelled' }, 'cancelled'],
    [{ outcome: 'offline' }, 'offline'],
    [{ outcome: 'unavailable' }, 'providerUnavailable'],
    [{ outcome: 'failed' }, 'providerRejected'],
  ])('%j sends nothing', async (answer, expected) => {
    const t = setup();
    t.identity.next = answer;
    expect(failure(await t.auth.providerLogin('apple'))).toBe(expected);
    expect(t.sent).toEqual([]);
    expectClosed(t);
  });
});

describe('second step', () => {
  test('the app stays closed until the code is right', async () => {
    const t = setup({ factors });
    await t.auth.start();
    expect(await t.auth.providerLogin('google')).toEqual({
      status: 'secondFactor',
    });
    expect(t.auth.currentUser).toBeNull();
    expect(await t.auth.accessToken()).toBeNull();
    t.wrongCodes.push(
      new Response('{"code":"mfa_verification_failed","msg":"synthetic"}', {
        status: 422,
        headers: { 'content-type': 'application/json' },
      })
    );
    expect(failure(await t.auth.verifySecondFactor('000000'))).toBe(
      'mfaInvalidCode'
    );
    expect(t.auth.currentUser).toBeNull();
    expect(await t.auth.accessToken()).toBeNull();
    expect(t.users.filter(Boolean)).toEqual([]);
    expect((await t.auth.verifySecondFactor('654321')).status).toBe('ok');
    expect(t.auth.currentUser?.id).toBe('user-1');
  });

  test('a closed app does not open on the missing step', async () => {
    const t = setup({ factors });
    await t.auth.providerLogin('google');
    await t.auth.start();
    await until(() => t.items.size === 0);
    expectClosed(t);
  });

  test('without an authenticator app the session ends', async () => {
    const t = setup({
      factors: [{ id: 'f-1', status: 'verified', factor_type: 'phone' }],
    });
    expect(failure(await t.auth.providerLogin('google'))).toBe('mfaRequired');
    expectClosed(t);
  });
});

test('signing out clears the provider’s library, even when it fails', async () => {
  const t = setup();
  await t.auth.providerLogin('google');
  expect(await t.auth.signOut()).toBe(true);
  expect(t.identity.signOuts).toBe(1);
  const failing = setup();
  await failing.auth.providerLogin('google');
  failing.identity.signOut = () => Promise.reject(new Error('synthetic'));
  expect(await failing.auth.signOut()).toBe(true);
  expect(failing.auth.currentUser).toBeNull();
});
