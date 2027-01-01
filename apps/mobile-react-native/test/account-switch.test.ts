// Who is signed in when accounts follow each other. Synthetic accounts only.
import { AuthRefreshDiscardedError } from '@supabase/auth-js';
import {
  PASSWORD_LOGIN_PATH,
  PROVIDER_LOGIN_PATH,
} from '../src/auth/auth-service';
import {
  type Answer,
  build,
  complete,
  expired,
  factors,
  gate,
  json,
  left,
  logout,
  pause,
  refresh,
  sessionOf,
  settled,
  signInAs,
  until,
} from './account-server';
import { jwt, KEY, now, stored } from './session-fixtures';

test('signing in waits for the renewal of an earlier account', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const t = build(expired(sessionOf('a', { factors })), {
    [PASSWORD_LOGIN_PATH]: signInAs('b'),
    [refresh]: async ({ refresh_token }) => {
      if (refresh_token === 'refresh-b') return json(sessionOf('b'));
      await held;
      // Complete, so the app would open for A.
      return json(sessionOf('a'));
    },
    [logout]: left,
  });
  // The renewal of A is out and unanswered when B signs in.
  const starting = t.auth.start();
  await until(() => t.requests.includes(refresh));
  const signingIn = t.auth.passwordLogin('b@example.test', 'pw');
  await until(() => t.requests.includes(PASSWORD_LOGIN_PATH));
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  await starting;
  expect(await signingIn).toEqual({ status: 'ok' });
  expect(t.auth.currentUser?.id).toBe('b');
  expect(t.users.filter(Boolean).map((user) => user?.id)).toEqual(['b']);
  expect(t.items.get(KEY)).toContain('refresh-b');
  expect(t.items.get(KEY)).not.toContain('refresh-a');
});

test('a session of another account than the one signing in is ended', async () => {
  const t = build(null, {
    [PASSWORD_LOGIN_PATH]: signInAs('b'),
    [refresh]: () => json(sessionOf('a')),
    [logout]: left,
  });
  await t.auth.start();
  expect(await t.auth.passwordLogin('b@example.test', 'pw')).toEqual({
    status: 'failed',
    failure: 'unknown',
  });
  expect(t.auth.currentUser).toBeNull();
  // The app never heard of the other account.
  expect(t.users.filter(Boolean)).toEqual([]);
  expect(t.requests).toContain(logout);
  expect(t.items.has(KEY)).toBe(false);
});

test('a sign-in is tried again when the earlier renewal was dropped', async () => {
  const t = build(null, {
    [PASSWORD_LOGIN_PATH]: signInAs('b'),
    [refresh]: () => json(sessionOf('b')),
  });
  await t.auth.start();
  const dropped = {
    data: { session: null, user: null },
    error: new AuthRefreshDiscardedError(),
  };
  jest
    .spyOn(t.client, 'refreshSession')
    .mockResolvedValueOnce(dropped as never);
  expect(await t.auth.passwordLogin('b@example.test', 'pw')).toEqual({
    status: 'ok',
  });
  expect(t.auth.currentUser?.id).toBe('b');
});

test('a second step that becomes due while the app is open ends the session', async () => {
  const t = build(sessionOf('a'), {
    [refresh]: () => json(sessionOf('a', { factors })),
    [logout]: left,
  });
  await t.auth.start();
  expect(t.auth.currentUser?.id).toBe('a');
  await t.client.refreshSession();
  expect(t.users.at(-1)).toBeNull();
  expect(t.auth.pendingSecondFactorEmail).toBeNull();
  await until(() => t.requests.includes(logout));
  await until(() => !t.items.has(KEY));
}, 20_000);

test('the same after a start without a connection', async () => {
  let online = false;
  const t = build(expired(sessionOf('a', { factors })), {
    [refresh]: () => {
      if (!online) throw new TypeError('Network request failed');
      return json(sessionOf('a', { factors }));
    },
    [logout]: left,
  });
  await t.auth.start();
  online = true;
  await until(() => t.requests.includes(logout));
  await until(() => !t.items.has(KEY));
  expect(t.auth.currentUser).toBeNull();
}, 20_000);

test('the code step of a sign-in is not cut short, then opens the app', async () => {
  const t = build(null, {
    [PASSWORD_LOGIN_PATH]: signInAs('a'),
    [refresh]: () => json(sessionOf('a', { factors })),
    '/factors/f-1/challenge': () =>
      json({ id: 'c-1', type: 'totp', expires_at: now() + 300 }),
    '/factors/f-1/verify': () => json(sessionOf('a', { factors }, 'aal2')),
    [logout]: left,
  });
  await t.auth.start();
  expect(await t.auth.passwordLogin('a@example.test', 'pw')).toEqual({
    status: 'secondFactor',
  });
  // A renewal while the person reads the code.
  await t.client.refreshSession();
  expect(t.auth.pendingSecondFactorEmail).not.toBeNull();
  expect(await t.auth.verifySecondFactor('654321')).toEqual({ status: 'ok' });
  expect(t.auth.currentUser?.id).toBe('a');
  expect(t.requests).not.toContain(logout);
});

test('a sign-out that finds no stored session is not confirmed', async () => {
  const t = build(sessionOf('a'), { [logout]: left });
  await t.auth.start();
  t.items.clear();
  expect(await t.auth.signOut()).toBe(false);
  expect(t.requests).toEqual([]);
  expect(t.auth.currentUser).toBeNull();
});

type App = ReturnType<typeof build>;
const ways = {
  password: (t: App) => t.auth.passwordLogin('b@example.test', 'pw'),
  google: (t: App) => t.auth.providerLogin('google'),
  apple: (t: App) => t.auth.providerLogin('apple'),
};
type Way = keyof typeof ways;
const everyWay = ['password', 'google', 'apple'] as const;

describe('a session that is stored but not open', () => {
  /** The renewal of A is out, as after a start without a connection. */
  const start = async () => {
    const renewal = gate();
    const login = gate();
    const answers = { login: signInAs('b') };
    const answerLogin: Answer = async (body) => {
      await login.held;
      return answers.login(body);
    };
    const t = build(complete(now() - 10), {
      [PASSWORD_LOGIN_PATH]: answerLogin,
      [PROVIDER_LOGIN_PATH]: answerLogin,
      [refresh]: async ({ refresh_token }) => {
        if (refresh_token === 'refresh-b') return json(sessionOf('b'));
        await renewal.held;
        return json(complete());
      },
      [logout]: left,
    });
    t.identity.next = {
      outcome: 'token',
      idToken: jwt({ sub: 'synthetic' }),
      nonce: 'n'.repeat(43),
    };
    const starting = t.auth.start();
    await until(() => t.requests.includes(refresh));
    const answered = async () => {
      renewal.release();
      await starting;
      await settled();
    };
    return { ...t, answers, answered, login };
  };
  const expectNobody = (t: App) => {
    expect(t.opened()).toEqual([]);
    expect(t.auth.currentUser).toBeNull();
    expect(t.items.has(KEY)).toBe(false);
  };

  test('opens once it is renewed when nobody signs in', async () => {
    const t = await start();
    await t.answered();
    expect(t.opened()).toContain('a');
  });

  test.each(everyWay)('stays closed during a sign-in by %s', async (way) => {
    const t = await start();
    const entering = ways[way](t);
    await t.answered();
    expectNobody(t);
    t.login.release();
    expect(await entering).toEqual({ status: 'ok' });
    await settled();
    expect(t.opened()).toEqual(['b']);
    expect(t.items.get(KEY)).toContain('refresh-b');
    expect(t.requests.filter((path) => path === logout)).toHaveLength(1);
  });

  test.each(everyWay)('stays closed after a refused %s', async (way) => {
    const t = await start();
    t.answers.login = () => json({ error: 'synthetic' }, 400);
    t.login.release();
    expect((await ways[way](t)).status).toBe('failed');
    await t.answered();
    expectNobody(t);
  });

  test.each([
    ['in the sheet', true],
    ['in the app', false],
  ])('stays closed after a cancel %s', async (_name, inSheet) => {
    const t = await start();
    t.identity.next = inSheet ? { outcome: 'cancelled' } : null;
    const entering = ways.google(t);
    if (!inSheet) {
      t.auth.cancelProviderLogin();
      t.identity.waiting[0]?.({ outcome: 'cancelled' });
    }
    expect(await entering).toEqual({ status: 'cancelled' });
    await t.answered();
    expectNobody(t);
  });
});

describe('a second step answered late', () => {
  const challenge = '/factors/f-1/challenge';
  const verify = '/factors/f-1/verify';

  /** A's code step waits at `heldPath`; B needs a second step with `ofB`. */
  const checking = async (
    options: { heldPath?: string; removalMs?: number; ofB?: object } = {}
  ) => {
    const { heldPath = verify, removalMs, ofB } = options;
    const { held, release } = gate();
    const hold =
      (path: string, answer: () => Response): Answer =>
      async () => {
        if (path === heldPath) await held;
        return answer();
      };
    let next = 'a';
    const login: Answer = (body) => signInAs(next)(body);
    const t = build(
      null,
      {
        [PASSWORD_LOGIN_PATH]: login,
        [PROVIDER_LOGIN_PATH]: login,
        [refresh]: ({ refresh_token }) =>
          json(
            refresh_token === 'refresh-a'
              ? sessionOf('a', { factors })
              : sessionOf('b', ofB)
          ),
        [challenge]: hold(challenge, () =>
          json({ id: 'c-1', type: 'totp', expires_at: now() + 300 })
        ),
        [verify]: hold(verify, () => json(sessionOf('a', { factors }, 'aal2'))),
        [logout]: left,
      },
      removalMs
    );
    t.identity.next = {
      outcome: 'token',
      idToken: jwt({ sub: 'synthetic' }),
      nonce: 'n'.repeat(43),
    };
    await t.auth.start();
    expect(await ways.password(t)).toEqual({ status: 'secondFactor' });
    next = 'b';
    const answer = t.auth.verifySecondFactor('654321');
    await until(() => t.requests.includes(heldPath));
    return { ...t, answer, release };
  };

  test.each([0, 5, 10, 20, 30, 40, 60])(
    'leaves nothing stored %i ms into a slow sign-out',
    async (ms) => {
      const t = await checking({ removalMs: 20 });
      const writes = jest.spyOn(t.items, 'set');
      const leaving = t.auth.signOut();
      await pause(ms);
      t.release();
      expect(await t.answer).toEqual({ status: 'cancelled' });
      await leaving;
      await pause(50);
      expect(writes).not.toHaveBeenCalled();
      expect(t.items.has(KEY)).toBe(false);
      expect(t.opened()).toEqual([]);
    }
  );

  test.each<[Way, boolean]>([
    ['password', true],
    ['password', false],
    ['google', true],
    ['google', false],
    ['apple', false],
  ])('leaves B signed in by %s (signed out first: %s)', async (way, first) => {
    const t = await checking();
    if (first) await t.auth.cancelSecondFactor();
    expect(await ways[way](t)).toEqual({ status: 'ok' });
    t.release();
    expect(await t.answer).toEqual({ status: 'cancelled' });
    await settled();
    expect(t.opened()).toEqual(['b']);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
    // Only A's session was ended.
    expect(t.requests.filter((path) => path === logout)).toHaveLength(1);
  });

  test('leaves B at a second step of their own', async () => {
    const t = await checking({ ofB: { factors } });
    await t.auth.signOut();
    expect(await ways.password(t)).toEqual({ status: 'secondFactor' });
    t.release();
    expect(await t.answer).toEqual({ status: 'cancelled' });
    await settled();
    expect(t.auth.pendingSecondFactorEmail).not.toBeNull();
    expect(t.items.get(KEY)).toContain('refresh-b');
  });

  test('is not sent once a sign-out came before the challenge', async () => {
    const t = await checking({ heldPath: challenge });
    await t.auth.signOut();
    t.release();
    expect(await t.answer).toEqual({ status: 'cancelled' });
    expect(t.requests).not.toContain(verify);
  });
});

test('a session that was already closed is not opened by a sign-in', async () => {
  const t = build(sessionOf('a'), {
    // The server answers with the same session as before.
    [PASSWORD_LOGIN_PATH]: signInAs('a'),
    [refresh]: () => json(sessionOf('a')),
    [logout]: left,
  });
  await t.auth.start();
  await t.auth.signOut();
  expect(await t.auth.passwordLogin('a@example.test', 'pw')).toEqual({
    status: 'failed',
    failure: 'unknown',
  });
  expect(t.auth.currentUser).toBeNull();
  expect(t.opened()).toEqual([]);
  expect(t.items.has(KEY)).toBe(false);
});

describe('a token of another account than its session', () => {
  const mixed = () => ({
    ...sessionOf('a'),
    access_token: sessionOf('b').access_token,
  });
  const expectNobody = async (t: App) => {
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    await until(() => !t.items.has(KEY));
  };

  test('is refused when the app starts', async () => {
    const t = build(mixed(), { [logout]: left });
    await t.auth.start();
    await expectNobody(t);
  });

  test('is refused at a sign-in', async () => {
    const t = build(null, {
      [PASSWORD_LOGIN_PATH]: signInAs('a'),
      [refresh]: () => json(mixed()),
      [logout]: left,
    });
    await t.auth.start();
    expect((await t.auth.passwordLogin('a@example.test', 'pw')).status).toBe(
      'failed'
    );
    await expectNobody(t);
  });

  test.each([
    ['token', mixed],
    ['session', () => sessionOf('b')],
  ])(
    'ends the session when a renewal has a %s of B',
    async (_name, renewed) => {
      const t = build(sessionOf('a'), {
        [refresh]: () => json(renewed()),
        [logout]: left,
      });
      await t.auth.start();
      await settled();
      expect(t.auth.currentUser?.id).toBe('a');
      // From here on nobody may open.
      t.users.length = 0;
      await t.client.refreshSession();
      await expectNobody(t);
    }
  );
});
