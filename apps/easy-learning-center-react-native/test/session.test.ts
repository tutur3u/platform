// Synthetic fixtures only. No real accounts, tokens or projects.
import { AuthClient } from '@supabase/auth-js';
import { TuturuuuAuthService } from '../src/auth/auth-service';
import { requiresAccountMfa } from '../src/auth/required-mfa-policy';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { OfflineError } from '../src/data/request';

const KEY = 'test-session';
const now = () => Math.floor(Date.now() / 1000);

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims: object) =>
  `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.c2ln`;

const user = (extra: object = {}) => ({
  id: 'user-1',
  aud: 'authenticated',
  email: 'p@example.test',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
});

const stored = (expiresAt: number, extra: object = {}, aal = 'aal1') => ({
  access_token: jwt({ sub: 'user-1', exp: expiresAt, aal }),
  refresh_token: 'refresh-1',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: expiresAt,
  user: user(extra),
});

/** The real auth client over in-memory storage and a scripted server. */
function build(session: object | null, respond: () => Promise<Response>) {
  const items = new Map<string, string>();
  if (session) items.set(KEY, JSON.stringify(session));
  const storage = {
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  };
  const requests: string[] = [];
  const client = new AuthClient({
    url: 'https://db.example.test/auth/v1',
    storage,
    storageKey: KEY,
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    fetch: async (input) => {
      requests.push(String(input));
      return respond();
    },
  });
  const backend = new SupabaseSessionBackend(client, storage, KEY, 50);
  return { backend, items, requests };
}

const offline = async (): Promise<Response> => {
  throw new TypeError('Network request failed');
};
const answer =
  (body: object, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

test('a valid stored session is restored without a request', async () => {
  const t = build(stored(now() + 3600), offline);
  await t.backend.start();
  expect(t.backend.currentSession?.user.id).toBe('user-1');
  expect(await t.backend.freshAccessToken()).toContain('.');
  expect(t.requests).toEqual([]);
});

test('unreadable stored data opens signed out', async () => {
  const t = build({ access_token: 1 }, offline);
  await t.backend.start();
  expect(t.backend.currentSession).toBeNull();
});

test('an expired token is refreshed before use', async () => {
  const fresh = { ...stored(now() + 3600), refresh_token: 'refresh-2' };
  const t = build(stored(now() - 10), answer(fresh));
  await t.backend.start();
  expect(await t.backend.freshAccessToken()).toBe(fresh.access_token);
  expect(t.items.get(KEY)).toContain('refresh-2');
});

test('a refused refresh ends the session', async () => {
  const t = build(
    stored(now() - 10),
    answer({ code: 'refresh_token_not_found', msg: 'gone' }, 400)
  );
  await t.backend.start();
  expect(await t.backend.freshAccessToken()).toBeNull();
});

test('an offline refresh is reported and keeps the session', async () => {
  const t = build(stored(now() - 10), offline);
  await t.backend.start();
  await expect(t.backend.freshAccessToken()).rejects.toThrow(OfflineError);
  expect(t.backend.currentSession).not.toBeNull();
  expect(t.items.has(KEY)).toBe(true);
});

test('sign-out ends this device only, and forgets it offline', async () => {
  const online = build(
    stored(now() + 3600),
    async () => new Response(null, { status: 204 })
  );
  await online.backend.start();
  await online.backend.signOut();
  expect(online.requests).toEqual([
    'https://db.example.test/auth/v1/logout?scope=local',
  ]);
  expect(online.items.size).toBe(0);

  const away = build(stored(now() + 3600), offline);
  await away.backend.start();
  await away.backend.signOut().catch(() => undefined);
  expect(away.items.has(KEY)).toBe(false);
  expect(away.backend.currentSession).toBeNull();
});

test('a verified factor closes the portal until aal2', () => {
  const { backend } = build(null, offline);
  const factors = [{ id: 'f', status: 'verified', factor_type: 'totp' }];
  const exp = now() + 3600;
  const needs = (session: object) =>
    backend.needsSecondFactor(session as never);
  expect(needs(stored(exp))).toBe(false);
  expect(needs(stored(exp, { factors }))).toBe(true);
  expect(needs(stored(exp, { factors }, 'aal2'))).toBe(false);
  expect(needs({ ...stored(exp), access_token: 'unreadable' })).toBe(true);
});

test('required-MFA policy keeps the portal closed until a fresh factor', () => {
  const requires = (app_metadata: object, claims: object) =>
    requiresAccountMfa({ access_token: jwt(claims), user: { app_metadata } });
  const policy = {
    tuturuuu_required_mfa: { required: true, verifiedAfter: 100 },
  };
  const exp = now() + 600;
  expect(requires({}, {})).toBe(false);
  expect(requires(policy, { exp, aal: 'aal1' })).toBe(true);
  const verified = (timestamp: number) => ({
    exp,
    aal: 'aal2',
    session_id: 's-1',
    amr: [{ method: 'totp', timestamp }],
  });
  expect(requires(policy, verified(now() - 5))).toBe(false);
  expect(requires(policy, verified(50))).toBe(true);
});

describe('cold start under required MFA', () => {
  const metadata = {
    app_metadata: {
      tuturuuu_required_mfa: { required: true, verifiedAfter: 1 },
    },
  };
  const session = (expired: boolean, aal: 'aal1' | 'aal2', extra = {}) => {
    const expiresAt = now() + (expired ? -3600 : 3600);
    return {
      ...stored(expiresAt, extra),
      access_token: jwt({
        sub: 'user-1',
        exp: expiresAt,
        aal,
        session_id: 's-1',
        amr: [
          {
            method: aal === 'aal2' ? 'totp' : 'password',
            timestamp: now() - 7100,
          },
        ],
      }),
    };
  };
  const open = (from: object, respond: () => Promise<Response>) => {
    const t = build(from, respond);
    const auth = new TuturuuuAuthService({
      session: t.backend,
      apiBase: 'https://platform.example.test',
      locale: 'en',
      platform: 'android',
      fetch: offline,
    });
    return { ...t, auth };
  };

  test('an expired verified session is refreshed and kept', async () => {
    const fresh = session(false, 'aal2', metadata);
    const t = open(session(true, 'aal2', metadata), answer(fresh));
    await t.auth.start();
    expect(t.requests).toHaveLength(1);
    expect(t.auth.currentUser?.id).toBe('user-1');
    expect(await t.auth.accessToken()).toBe(fresh.access_token);
  });

  test('a refresh without the second step is still blocked', async () => {
    const t = open(
      session(true, 'aal1', metadata),
      answer(session(false, 'aal1', metadata))
    );
    await t.auth.start();
    expect(t.requests.at(-1)).toContain('/logout?scope=local');
    expect(t.items.has(KEY)).toBe(false);
    expect(await t.auth.accessToken()).toBeNull();
  });

  test('an unexpired partial session is ended without a refresh', async () => {
    const t = open(session(false, 'aal1', metadata), answer({}));
    await t.auth.start();
    expect(t.requests).toEqual([
      'https://db.example.test/auth/v1/logout?scope=local',
    ]);
    expect(t.items.has(KEY)).toBe(false);
  });

  test.each([
    ['offline', offline],
    ['a hung connection', () => new Promise<Response>(() => {})],
  ])('%s keeps the session but not portal access', async (_name, respond) => {
    const t = open(session(true, 'aal2', metadata), respond);
    const limit = jest.spyOn(t.backend, 'freshAccessToken');
    const real = SupabaseSessionBackend.prototype.freshAccessToken;
    limit.mockImplementation(() => real.call(t.backend, 50));
    await t.auth.start();
    expect(t.items.has(KEY)).toBe(true);
    expect(t.auth.currentUser).toBeNull();
    await expect(t.auth.accessToken()).rejects.toThrow(OfflineError);
  });

  test('a policy turned on since the last refresh is enforced', async () => {
    const t = open(
      session(true, 'aal1'),
      answer(session(false, 'aal1', metadata))
    );
    await t.auth.start();
    expect(t.auth.currentUser?.id).toBe('user-1');
    expect(await t.auth.accessToken()).toBeNull();
    expect(t.auth.currentUser).toBeNull();
  });
});
