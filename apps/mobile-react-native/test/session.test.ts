// Synthetic fixtures only. No real accounts, tokens or projects.
import { AuthClient } from '@supabase/auth-js';
import { TuturuuuAuthService } from '../src/auth/auth-service';
import { requiresAccountMfa } from '../src/auth/required-mfa-policy';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { SessionStorage } from '../src/auth/session-storage';
import { boundedFetch, OfflineError } from '../src/data/request';
import { AppSession } from '../src/state/app-session';
import { TasksController } from '../src/state/tasks-controller';
import { apiFor, FakeAuth, FakeBackend, twoWorkspaces } from './fakes';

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
function build(
  session: object | null,
  respond: (url: string) => Promise<Response>
) {
  const items = new Map<string, string>();
  if (session) items.set(KEY, JSON.stringify(session));
  const storage = new SessionStorage({
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  });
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
      return respond(String(input));
    },
  });
  const backend = new SupabaseSessionBackend(client, storage, KEY, 50);
  return { backend, client, items, requests };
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
  expect(t.backend.currentSession).toBeNull();
  expect(t.items.has(KEY)).toBe(false);
});

// The fixture gives up after 50 ms. The auth client still retries the
// initial session and getSession against the scripted fetch until they settle.
async function withRefreshClock(check: () => Promise<void>) {
  jest.useFakeTimers();
  try {
    const outcome = check();
    await jest.advanceTimersByTimeAsync(50);
    await outcome;
  } finally {
    try {
      await jest.runAllTimersAsync();
    } finally {
      jest.useRealTimers();
    }
  }
}

test('an offline refresh is reported and keeps the session', () =>
  withRefreshClock(async () => {
    const t = build(stored(now() - 10), offline);
    await t.backend.start();
    await expect(t.backend.freshAccessToken()).rejects.toThrow(OfflineError);
    expect(t.backend.currentSession).not.toBeNull();
    expect(t.items.has(KEY)).toBe(true);
  }));

test('sign-out ends this device only, and forgets it offline', async () => {
  const online = build(
    stored(now() + 3600),
    async () => new Response(null, { status: 204 })
  );
  await online.backend.start();
  expect(await online.backend.signOut()).toBe(true);
  expect(online.requests).toEqual([
    'https://db.example.test/auth/v1/logout?scope=local',
  ]);
  expect(online.items.size).toBe(0);

  const away = build(stored(now() + 3600), offline);
  await away.backend.start();
  expect(await away.backend.signOut()).toBe(false);
  expect(away.items.has(KEY)).toBe(false);
  expect(away.backend.currentSession).toBeNull();
});

test.each([
  ['a server error', 503, false],
  // The server no longer accepts the session, so there is nothing to end.
  ['an already ended session', 401, true],
])(
  'sign-out after %s (%i) is confirmed: %s',
  async (_name, code, confirmed) => {
    const t = build(stored(now() + 3600), answer({ msg: 'synthetic' }, code));
    await t.backend.start();
    expect(await t.backend.signOut()).toBe(confirmed);
    expect(t.items.has(KEY)).toBe(false);
  }
);

test('a sign-out the device cannot finish is reported', async () => {
  const t = build(
    stored(now() + 3600),
    async () => new Response(null, { status: 204 })
  );
  await t.backend.start();
  t.items.delete = () => {
    throw new Error('synthetic');
  };
  await expect(t.backend.signOut()).rejects.toThrow('synthetic');
  expect(t.backend.currentSession).toBeNull();
});

test('a session the device kept is not used again', async () => {
  let respond = offline;
  const t = build(stored(now() + 3600), () => respond());
  await t.backend.start();
  const remove = t.items.delete;
  t.items.delete = () => {
    throw new Error('synthetic');
  };
  await expect(t.backend.signOut()).rejects.toThrow('synthetic');
  expect(t.items.has(KEY)).toBe(true);

  // The server is back and the kept session is due for its timed refresh.
  const next = { ...stored(now() + 7200), refresh_token: 'refresh-2' };
  respond = answer(next);
  t.requests.length = 0;
  jest.useFakeTimers({ now: Date.now() + 3_570_000 });
  try {
    await t.client.startAutoRefresh();
    await jest.advanceTimersByTimeAsync(60_000);
    await t.client.stopAutoRefresh();
  } finally {
    jest.useRealTimers();
  }
  expect(t.requests).toEqual([]);
  expect(t.backend.currentSession).toBeNull();

  // A new sign-in is saved and used as usual.
  t.items.delete = remove;
  await t.backend.hydrate('refresh-1');
  expect(t.backend.currentSession).not.toBeNull();
  expect((await t.client.getSession()).data.session?.refresh_token).toBe(
    'refresh-2'
  );
});

test('a refused session is closed even when the device keeps it', async () => {
  const t = build(
    stored(now() - 10),
    answer({ code: 'refresh_token_not_found', msg: 'gone' }, 400)
  );
  await t.backend.start();
  // The client also deletes entries it never saved, which works.
  t.items.delete = (key) => {
    if (key === KEY) throw new Error('synthetic');
    return false;
  };
  expect(await t.backend.freshAccessToken()).toBeNull();
  expect(t.backend.currentSession).toBeNull();
  expect(t.items.has(KEY)).toBe(true);
  expect((await t.client.getSession()).data.session).toBeNull();
});

test('a verified factor closes the app until aal2', () => {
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

test('only verified authenticator apps count as a second step', async () => {
  const factors = [
    { id: 'app', status: 'verified', factor_type: 'totp' },
    { id: 'unfinished', status: 'unverified', factor_type: 'totp' },
    { id: 'phone', status: 'verified', factor_type: 'phone' },
  ];
  const t = build(stored(now() + 3600, { factors }), offline);
  await t.backend.start();
  expect(await t.backend.verifiedTotpFactorIds()).toEqual(['app']);
  expect(t.requests).toEqual([]);
});

test('required-MFA policy keeps the app closed until a fresh factor', () => {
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
  const open = (from: object, respond: (url: string) => Promise<Response>) => {
    const t = build(from, respond);
    const auth = new TuturuuuAuthService({
      session: t.backend,
      apiBase: 'https://platform.example.test',
      locale: 'en',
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
    expect(t.auth.currentUser).toBeNull();
    await t.auth.signOut();
    expect(t.requests.at(-1)).toContain('/logout?scope=local');
    expect(t.items.has(KEY)).toBe(false);
    expect(await t.auth.accessToken()).toBeNull();
  });

  test('an unexpired partial session is ended without a refresh', async () => {
    const t = open(session(false, 'aal1', metadata), answer({}));
    await t.auth.start();
    expect(t.auth.currentUser).toBeNull();
    await t.auth.signOut();
    expect(t.requests).toEqual([
      'https://db.example.test/auth/v1/logout?scope=local',
    ]);
    expect(t.items.has(KEY)).toBe(false);
  });

  test.each([
    ['offline', offline],
    ['a hung connection', () => new Promise<Response>(() => {})],
  ])('%s keeps the session but not access', async (_name, respond) => {
    const t = open(session(true, 'aal2', metadata), respond);
    jest.useFakeTimers({ now: Date.now() });
    try {
      let started = false;
      const start = t.auth.start().then(() => (started = true));
      await jest.advanceTimersByTimeAsync(5_000);
      expect(started).toBe(true);
      await start;
    } finally {
      jest.useRealTimers();
    }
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

describe('sign-out', () => {
  /** Answers /logout only when released; everything else at once. */
  const slowLogout = (token: () => Promise<Response>) => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const respond = async (url: string) => {
      if (!url.includes('/logout')) return token();
      await gate;
      return new Response(null, { status: 204 });
    };
    return { respond, release: () => release() };
  };
  const next = { ...stored(now() + 3600), refresh_token: 'refresh-b' };

  test.each([
    ['a valid token', 3600, ['/logout?scope=local']],
    [
      'an expired token',
      -10,
      ['/token?grant_type=refresh_token', '/logout?scope=local'],
    ],
  ])(
    '%s leaves the device before the server answers',
    async (_name, expiresIn, paths) => {
      const { respond, release } = slowLogout(answer(next));
      const t = build(stored(now() + expiresIn), respond);
      await t.backend.start();
      const leaving = t.backend.signOut();
      // The request is out and unanswered.
      while (!t.requests.some((url) => url.includes('/logout'))) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      expect(t.items.size).toBe(0);

      release();
      await leaving;
      // The server still revoked the session.
      expect(t.requests).toEqual(
        paths.map((path) => `https://db.example.test/auth/v1${path}`)
      );
      expect(t.items.size).toBe(0);
    }
  );

  test('a slow one never removes the next account', async () => {
    const { respond, release } = slowLogout(answer(next));
    const t = build(stored(now() + 3600), respond);
    await t.backend.start();
    const leaving = t.backend.signOut();
    expect(t.backend.currentSession).toBeNull();
    const entering = t.backend.hydrate('refresh-b');
    release();
    await Promise.all([leaving, entering]);
    expect(t.backend.currentSession).not.toBeNull();
    expect(t.items.get(KEY)).toContain('refresh-b');
  });

  test('refreshing the token first never reopens the app', async () => {
    const { respond, release } = slowLogout(answer(next));
    const t = build(stored(now() + 40), respond);
    await t.backend.start();
    const seen: unknown[] = [];
    t.backend.onSessionChange((session) => seen.push(session));
    const leaving = t.backend.signOut();
    release();
    await leaving;
    expect(t.requests.some((url) => url.includes('/token'))).toBe(true);
    expect(seen).toEqual([null]);
    expect(t.items.has(KEY)).toBe(false);
  });
});

test.each([
  ['offline', offline],
  ['a server error', answer({}, 503)],
])('%s on refresh shows offline and keeps the session', (_n, respond) =>
  withRefreshClock(async () => {
    const t = build(stored(now() - 10), respond);
    await t.backend.start();
    const lost = jest.fn();
    const server = new FakeBackend({});
    const controller = new TasksController(
      apiFor(server, () => t.backend.freshAccessToken()),
      lost
    );
    await controller.refresh();
    expect(controller.getSnapshot().workspacesFailure).toBe('offline');
    expect(server.requests).toEqual([]);
    expect(lost).not.toHaveBeenCalled();
    expect(t.backend.currentSession).not.toBeNull();
  })
);

test('a session that cannot be read opens at sign-in', async () => {
  const auth = new FakeAuth();
  auth.start = async () => {
    throw new Error('keystore unavailable');
  };
  const session = new AppSession(auth, apiFor(twoWorkspaces()));
  await session.start();
  expect(session.getSnapshot()).toMatchObject({ ready: true, user: null });
});

test('auth requests give up on a stalled connection', async () => {
  jest.useFakeTimers();
  try {
    const stalled = boundedFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error()));
        })
    );
    const outcome = expect(stalled('https://db.example.test')).rejects.toThrow(
      OfflineError
    );
    await jest.advanceTimersByTimeAsync(20_000);
    await outcome;
  } finally {
    jest.useRealTimers();
  }
});
