// Synthetic fixtures only. No real people, accounts, tokens or projects.
import { AuthApiError } from '@supabase/auth-js';
import {
  type AuthResult,
  authEndpoints,
  mapAuthResponse,
  type ParentUser,
  TuturuuuAuthService,
} from '../src/auth/auth-service';
import type { AuthSession, SessionBackend } from '../src/auth/session-backend';
import { FakeBackend, type FakeResponse, headersOf, json } from './fakes';

const email = 'p@example.test';

/**
 * In-memory session backend. `pendingAfterHydrate` makes the next sign-in an
 * aal1 session that needs an authenticator code.
 */
class FakeSessionBackend implements SessionBackend {
  currentSession: AuthSession | null = null;
  pending = false;
  pendingAfterHydrate = false;
  stillRequiredAfterVerify = false;
  factors = ['factor-1'];
  verifyError: Error | null = null;
  readonly hydrated: string[] = [];
  readonly challenges: string[] = [];
  refreshes = 0;
  signOuts = 0;
  private readonly listeners: ((session: AuthSession | null) => void)[] = [];

  private set(session: AuthSession | null) {
    this.currentSession = session;
    for (const listener of this.listeners) listener(session);
  }

  async start() {}

  onSessionChange(listener: (session: AuthSession | null) => void) {
    this.listeners.push(listener);
  }

  async hydrate(refreshToken: string, userId: string) {
    this.hydrated.push(refreshToken);
    this.pending = this.pendingAfterHydrate;
    this.set({
      access_token: 'synthetic-access',
      user: { id: userId, email, app_metadata: {} },
    });
  }

  async freshAccessToken() {
    return this.currentSession?.access_token ?? null;
  }

  needsSecondFactor() {
    return this.pending;
  }

  async verifiedTotpFactorIds() {
    return this.factors;
  }

  async challengeAndVerify(factorId: string, code: string) {
    this.challenges.push(`challenge-${this.challenges.length + 1}:${factorId}`);
    if (this.verifyError) throw this.verifyError;
    if (code !== '654321') {
      throw new AuthApiError('Invalid TOTP code', 422, undefined);
    }
    this.pending = this.stillRequiredAfterVerify;
    this.set(this.currentSession);
  }

  async refresh() {
    this.refreshes++;
  }

  async prepareSignOut() {}

  async signOut() {
    this.signOuts++;
    this.pending = false;
    this.set(null);
    return true;
  }
}

/** Unsigned, and read only for whose session it is. */
const accessToken = `e30.${Buffer.from('{"sub":"user-1"}').toString('base64url')}.c2ln`;
const okSession = () =>
  json({
    session: { access_token: accessToken, refresh_token: 'synthetic-refresh' },
  });

function build(routes?: Record<string, () => FakeResponse>) {
  const session = new FakeSessionBackend();
  const api = new FakeBackend(
    routes ?? {
      [authEndpoints.passwordLogin]: okSession,
      [authEndpoints.otpSend]: () => json({ success: true }),
      [authEndpoints.otpVerify]: okSession,
    }
  );
  const auth = new TuturuuuAuthService({
    session,
    apiBase: 'https://platform.example.test',
    locale: 'vi',
    platform: 'android',
    fetch: api.fetch,
    revoke: async () => undefined,
  });
  const bodies = () =>
    api.requests.map(({ init }) => JSON.parse(String(init.body)));
  return { auth, session, api, bodies };
}

const failure = (result: AuthResult) =>
  result.status === 'failed' ? result.failure : result.status;
const map = (response: FakeResponse) =>
  mapAuthResponse({ ...response, headers: headersOf(response.headers) });

describe('security check token', () => {
  test('password sign-in sends it with the mobile client fields', async () => {
    const t = build();
    await t.auth.passwordLogin(email, 'pw', 'tk-1');
    expect(t.bodies()).toEqual([
      {
        client: 'mobile',
        locale: 'vi',
        email,
        password: 'pw',
        captchaToken: 'tk-1',
      },
    ]);
    expect(t.api.requests[0]?.init.credentials).toBe('omit');
  });

  test('code send sends it with the native platform', async () => {
    const t = build();
    await t.auth.sendOtp(email, 'tk-2');
    expect(t.bodies()[0]).toMatchObject({
      captchaToken: 'tk-2',
      platform: 'android',
      signInOnly: true,
    });
  });

  test('code verify never carries one; missing tokens are omitted', async () => {
    const t = build();
    await t.auth.verifyOtp(email, '123456');
    await t.auth.passwordLogin(email, 'pw', '');
    await t.auth.sendOtp(email);
    expect(t.bodies()).toHaveLength(3);
    for (const body of t.bodies())
      expect(body).not.toHaveProperty('captchaToken');
  });
});

describe('sign-in codes', () => {
  const settings = `${authEndpoints.otpSettings}?client=mobile&platform=android`;

  test('are on only when the platform says so for this device', async () => {
    const t = build({ [settings]: () => json({ otpEnabled: true }) });
    expect(await t.auth.codeSignInAvailable()).toBe(true);
    expect(t.api.requests).toMatchObject([
      {
        url: `https://platform.example.test${settings}`,
        init: { method: 'GET', credentials: 'omit' },
      },
    ]);
  });

  test.each<[string, () => FakeResponse]>([
    ['off', () => json({ otpEnabled: false })],
    ['a server error', () => json({ otpEnabled: true }, 500)],
    ['another type', () => json({ otpEnabled: 'true' })],
    ['no answer inside', () => json({})],
    ['not JSON', () => ({ status: 200, body: '<html>' })],
    [
      'no connection',
      () => {
        throw new TypeError('Network request failed');
      },
    ],
  ])('stay hidden for %s', async (_name, answer) => {
    const t = build({ [settings]: answer });
    expect(await t.auth.codeSignInAvailable()).toBe(false);
    expect(t.api.requests).toHaveLength(1);
  });
});

describe('response mapping', () => {
  test('rejected check is a security check failure', () => {
    for (const response of [
      json({ error: 'Turnstile verification is required' }, 400),
      json({ error: 'captcha protection: failed' }, 400),
      { status: 403, body: '', headers: { 'x-abuse-challenge': '1' } },
    ]) {
      expect(failure(map(response))).toBe('securityCheck');
    }
  });

  test('wrong credentials and rate limits keep their meaning', () => {
    expect(failure(map(json({ error: 'Invalid login' }, 400)))).toBe(
      'invalidCredentials'
    );
    expect(map(json({ error: 'x', retryAfter: 30 }, 429))).toEqual({
      status: 'failed',
      failure: 'rateLimited',
      retryAfter: 30,
    });
  });

  test.each([
    ['no token', {}],
    ['an unreadable token', { access_token: 'synthetic' }],
  ])('an answer with %s opens nothing', async (_name, part) => {
    const t = build({
      [authEndpoints.passwordLogin]: () =>
        json({ session: { refresh_token: 'synthetic-refresh', ...part } }),
    });
    expect(failure(await t.auth.passwordLogin(email, 'pw'))).toBe('unknown');
    expect(t.session.hydrated).toEqual([]);
  });

  test('a rejected check never hydrates a session', async () => {
    const t = build({
      [authEndpoints.passwordLogin]: () =>
        json({ error: 'Turnstile token invalid' }, 400),
    });
    const result = await t.auth.passwordLogin(email, 'pw', 'expired');
    expect(failure(result)).toBe('securityCheck');
    expect(t.session.hydrated).toEqual([]);
  });
});

describe('second step', () => {
  async function pending() {
    const t = build();
    t.session.pendingAfterHydrate = true;
    const users: (ParentUser | null)[] = [];
    t.auth.onUserChange((user) => users.push(user));
    const result = await t.auth.passwordLogin(email, 'pw', 'tk');
    return { ...t, users, result };
  }

  test('no factor required: signed in at once', async () => {
    const t = build();
    expect(await t.auth.passwordLogin(email, 'pw', 'tk')).toEqual({
      status: 'ok',
    });
    expect(t.session.hydrated).toEqual(['synthetic-refresh']);
    expect(t.auth.currentUser?.email).toBe(email);
  });

  test('partial session stays hidden from the portal', async () => {
    const t = await pending();
    expect(t.result.status).toBe('secondFactor');
    expect(t.auth.currentUser).toBeNull();
    expect(await t.auth.accessToken()).toBeNull();
    expect(t.auth.pendingSecondFactorEmail).toBe(email);
    expect(t.users).toEqual([null]);
  });

  test('each attempt opens a fresh challenge', async () => {
    const t = await pending();
    expect(failure(await t.auth.verifySecondFactor('000000'))).toBe(
      'mfaInvalidCode'
    );
    expect(t.auth.currentUser).toBeNull();
    expect((await t.auth.verifySecondFactor('654321')).status).toBe('ok');
    expect(t.session.challenges).toEqual([
      'challenge-1:factor-1',
      'challenge-2:factor-1',
    ]);
    expect(t.users.at(-1)?.email).toBe(email);
  });

  test('rate limited code keeps the partial session', async () => {
    const t = await pending();
    t.session.verifyError = new AuthApiError('Too many', 429, undefined);
    expect(failure(await t.auth.verifySecondFactor('654321'))).toBe(
      'rateLimited'
    );
    expect(t.session.signOuts).toBe(0);
    expect(t.auth.pendingSecondFactorEmail).toBe(email);
  });

  test('no authenticator app factor: refused and signed out', async () => {
    const t = build();
    t.session.pendingAfterHydrate = true;
    t.session.factors = [];
    expect(failure(await t.auth.passwordLogin(email, 'pw', 'tk'))).toBe(
      'mfaRequired'
    );
    expect(t.session.signOuts).toBe(1);
    expect(t.session.currentSession).toBeNull();
  });

  test('policy still unmet after the code: refreshed, then signed out', async () => {
    const t = await pending();
    t.session.stillRequiredAfterVerify = true;
    expect(failure(await t.auth.verifySecondFactor('654321'))).toBe(
      'mfaRequired'
    );
    expect(t.session.refreshes).toBe(1);
    expect(t.session.signOuts).toBe(1);
    expect(t.auth.currentUser).toBeNull();
  });

  test('cancel revokes the partial session', async () => {
    const t = await pending();
    await t.auth.cancelSecondFactor();
    expect(t.session.signOuts).toBe(1);
    expect(t.auth.pendingSecondFactorEmail).toBeNull();
    expect(failure(await t.auth.verifySecondFactor('654321'))).toBe(
      'sessionLost'
    );
  });

  test('startup discards only an incomplete session', async () => {
    const partial = await pending();
    await partial.auth.start();
    expect(partial.session.signOuts).toBe(1);

    const complete = build();
    await complete.auth.passwordLogin(email, 'pw');
    await complete.auth.start();
    expect(complete.session.signOuts).toBe(0);
    expect(complete.auth.currentUser).not.toBeNull();
  });
});

test('a slow start leaves the sign-in that overtook it alone', async () => {
  const t = build();
  const { session } = t;
  session.currentSession = {
    access_token: 'synthetic-access',
    user: { id: 'user-0', email, app_metadata: {} },
  };
  session.pending = true;
  let refuse = () => {};
  session.freshAccessToken = () =>
    new Promise((resolve) => {
      refuse = () => resolve(null);
    });
  const starting = t.auth.start();
  await Promise.resolve();
  session.pendingAfterHydrate = true;
  expect(await t.auth.passwordLogin(email, 'pw')).toEqual({
    status: 'secondFactor',
  });
  const { signOuts } = session;
  refuse();
  await starting;
  expect(session.signOuts).toBe(signOuts);
  expect(session.currentSession?.user.id).toBe('user-1');
});
