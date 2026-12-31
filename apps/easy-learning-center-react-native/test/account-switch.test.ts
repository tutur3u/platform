// Who is signed in when accounts follow each other. Synthetic accounts only.
import { AuthRefreshDiscardedError } from '@supabase/auth-js';
import { CHILDREN_PATH, NOTICES_PATH, ParentApi } from '../src/data/parent-api';
import { AppSession } from '../src/state/app-session';
import {
  type Answer,
  anyone,
  build,
  complete,
  expired,
  factors,
  gate,
  json,
  KEY,
  LOGIN,
  logout,
  now,
  outdated,
  pause,
  refresh,
  sessionOf,
  settled,
  until,
  verify,
} from './account-server';

describe('signing in', () => {
  test('waits for the renewal of an earlier account', async () => {
    const { held, release } = gate();
    const t = build(expired(sessionOf('a', { factors })), {
      ...anyone,
      [refresh]: async ({ refresh_token }) => {
        if (refresh_token === 'refresh-b') return json(sessionOf('b'));
        await held;
        // Complete, so the app would open for A.
        return json(sessionOf('a'));
      },
    });
    const starting = t.auth.start();
    await until(() => t.requests.includes(refresh));
    const signingIn = t.auth.passwordLogin('b@example.test', 'pw');
    await until(() => t.requests.includes(LOGIN));
    await settled();
    release();
    await starting;
    expect(await signingIn).toEqual({ status: 'ok' });
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.opened()).toEqual(['b']);
    expect(t.items.get(KEY)).toContain('refresh-b');
    expect(t.items.get(KEY)).not.toContain('refresh-a');
  });

  test('ends a session of another account than the one signing in', async () => {
    const t = build(null, {
      ...anyone,
      [refresh]: () => json(sessionOf('a')),
    });
    await t.auth.start();
    expect(await t.auth.passwordLogin('b@example.test', 'pw')).toEqual({
      status: 'failed',
      failure: 'unknown',
    });
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    expect(t.requests).toContain(logout);
    expect(t.items.has(KEY)).toBe(false);
  });

  test('is tried again when the earlier renewal was dropped', async () => {
    const t = build(null, anyone);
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

  test('as B ends the session of an answer for A that comes later', async () => {
    const { held, release } = gate();
    const t = build(null, {
      ...anyone,
      [LOGIN]: async (body, bearer) => {
        if (body.email === 'a@example.test') await held;
        return anyone[LOGIN]!(body, bearer);
      },
    });
    await t.auth.start();
    const first = t.auth.passwordLogin('a@example.test', 'pw');
    const second = await t.auth.passwordLogin('b@example.test', 'pw');
    expect(second).toEqual({ status: 'ok' });
    release();
    expect(await first).toEqual({ status: 'cancelled' });
    await until(() => t.ended.length === 1);
    expect(t.ended[0]).toBe(sessionOf('a').access_token);
    expect(t.opened()).toEqual(['b']);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
  });

  test('does not open a session that was already closed', async () => {
    const t = build(sessionOf('a'), anyone);
    await t.auth.start();
    await t.auth.signOut();
    // The server answers with the same session as before.
    expect(await t.auth.passwordLogin('a@example.test', 'pw')).toEqual({
      status: 'failed',
      failure: 'unknown',
    });
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    expect(t.items.has(KEY)).toBe(false);
  });

  test('as B is not undone by a slow sign-out of A', async () => {
    const { held, release } = gate();
    const t = build(sessionOf('a'), anyone);
    await t.auth.start();
    // Removing the phone from alerts can take a moment.
    const leaving = t.auth.signOut(() => held);
    const entering = t.auth.passwordLogin('b@example.test', 'pw');
    await until(() => t.requests.includes(LOGIN));
    await settled();
    expect(t.opened()).toEqual([]);
    release();
    expect(await leaving).toBe(true);
    expect(await entering).toEqual({ status: 'ok' });
    expect(t.ended).toHaveLength(1);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
  });
});

describe('a session that is stored but not open', () => {
  test.each([
    ['accepted', 200, ['b']],
    ['refused', 400, []],
  ])(
    'never opens while another sign-in runs that is %s',
    async (_name, code, opened) => {
      const renewal = gate();
      const login = gate();
      const t = build(outdated(), {
        ...anyone,
        [LOGIN]: async (body, bearer) => {
          await login.held;
          return code === 200
            ? anyone[LOGIN]!(body, bearer)
            : json({ error: 'Invalid login' }, code);
        },
        [refresh]: async (body, bearer) => {
          if (body.refresh_token === 'refresh-b') {
            return anyone[refresh]!(body, bearer);
          }
          await renewal.held;
          return json(complete());
        },
      });
      // The renewal is out, as after a start without a connection.
      const starting = t.auth.start();
      await until(() => t.requests.includes(refresh));
      const entering = t.auth.passwordLogin('b@example.test', 'pw');
      renewal.release();
      await starting;
      await settled();
      expect(t.opened()).toEqual([]);
      expect(t.auth.currentUser).toBeNull();
      expect(t.items.has(KEY)).toBe(false);
      login.release();
      await entering;
      await settled();
      expect(t.opened()).toEqual(opened);
      expect(t.auth.currentUser?.id).toBe(opened[0]);
      expect(t.items.get(KEY) ?? '').not.toContain('refresh-a');
      expect(t.ended).toHaveLength(1);
    }
  );
});

describe('a sign-in overtaken while its session is opened', () => {
  const start = async () => {
    const { held, release } = gate();
    const t = build(null, {
      ...anyone,
      [refresh]: async (body, bearer) => {
        if (body.refresh_token === 'refresh-a') await held;
        return anyone[refresh]!(body, bearer);
      },
    });
    await t.auth.start();
    const first = t.auth.passwordLogin('a@example.test', 'pw');
    await until(() => t.requests.includes(refresh));
    return { ...t, first, release };
  };

  test.each([['before'], ['after']])(
    'by a sign-out opens nothing, answered %s its end',
    async (when) => {
      const t = await start();
      const leaving = t.auth.signOut();
      if (when === 'after') await leaving;
      t.release();
      expect(await t.first).toEqual({ status: 'cancelled' });
      await leaving;
      await settled();
      expect(t.opened()).toEqual([]);
      expect(t.auth.currentUser).toBeNull();
      expect(t.items.has(KEY)).toBe(false);
      expect(t.ended).toContain(sessionOf('a').access_token);
    }
  );

  test('by a newer sign-in opens only the newer account', async () => {
    const t = await start();
    const second = t.auth.passwordLogin('b@example.test', 'pw');
    await until(() => t.requests.filter((path) => path === LOGIN).length === 2);
    await settled();
    t.release();
    expect(await t.first).toEqual({ status: 'cancelled' });
    expect(await second).toEqual({ status: 'ok' });
    await settled();
    expect(t.opened()).toEqual(['b']);
    expect(t.items.get(KEY)).toContain('refresh-b');
    expect(t.ended).toContain(sessionOf('a').access_token);
    expect(t.ended).not.toContain(sessionOf('b').access_token);
  });
});

describe('the second step', () => {
  const challenge: Record<string, Answer> = {
    '/factors/f-1/challenge': () =>
      json({ id: 'c-1', type: 'totp', expires_at: now() + 300 }),
  };
  const pendingA = { [refresh]: () => json(sessionOf('a', { factors })) };

  test('is not cut short by a renewal, then opens the app', async () => {
    const t = build(null, {
      ...anyone,
      ...challenge,
      ...pendingA,
      [verify]: () => json(sessionOf('a', { factors }, 'aal2')),
    });
    await t.auth.start();
    expect(await t.auth.passwordLogin('a@example.test', 'pw')).toEqual({
      status: 'secondFactor',
    });
    await t.client.refreshSession();
    expect(t.auth.pendingSecondFactorEmail).not.toBeNull();
    expect(await t.auth.verifySecondFactor('654321')).toEqual({ status: 'ok' });
    expect(t.auth.currentUser?.id).toBe('a');
    expect(t.requests).not.toContain(logout);
  });

  test('opens nothing when its answer comes after a sign-out', async () => {
    const { held, release } = gate();
    const t = build(null, {
      ...anyone,
      ...challenge,
      ...pendingA,
      [verify]: async () => {
        await held;
        return json(sessionOf('a', { factors }, 'aal2'));
      },
    });
    await t.auth.start();
    await t.auth.passwordLogin('a@example.test', 'pw');
    const checking = t.auth.verifySecondFactor('654321');
    await until(() => t.requests.includes(verify));
    await t.auth.signOut();
    release();
    expect(await checking).toEqual({ status: 'cancelled' });
    await until(() => !t.items.has(KEY));
    expect(t.opened()).toEqual([]);
    expect(t.auth.currentUser).toBeNull();
  });

  /** A's code is on its way; the answer waits for `release`. */
  const checking = async (removalMs = 0, ofB: object = {}) => {
    const { held, release } = gate();
    const t = build(
      null,
      {
        ...anyone,
        ...challenge,
        [refresh]: (body) =>
          body.refresh_token === 'refresh-a'
            ? json(sessionOf('a', { factors }))
            : json(sessionOf('b', ofB)),
        [verify]: async () => {
          await held;
          return json(sessionOf('a', { factors }, 'aal2'));
        },
      },
      undefined,
      removalMs
    );
    await t.auth.start();
    await t.auth.passwordLogin('a@example.test', 'pw');
    const answer = t.auth.verifySecondFactor('654321');
    await until(() => t.requests.includes(verify));
    return { ...t, answer, release };
  };

  test.each([0, 5, 10, 20, 30, 40, 60])(
    'leaves nothing stored when answered %i ms into a slow sign-out',
    async (ms) => {
      const t = await checking(20);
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

  test('of A leaves B signed in when its answer comes later', async () => {
    const t = await checking();
    await t.auth.signOut();
    expect(await t.auth.passwordLogin('b@example.test', 'pw')).toEqual({
      status: 'ok',
    });
    t.release();
    expect(await t.answer).toEqual({ status: 'cancelled' });
    await settled();
    expect(t.opened()).toEqual(['b']);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
    expect(t.ended).not.toContain(sessionOf('b').access_token);
  });

  test('of A leaves B at the second step when it is accepted later', async () => {
    const t = await checking(0, { factors });
    await t.auth.signOut();
    expect(await t.auth.passwordLogin('b@example.test', 'pw')).toEqual({
      status: 'secondFactor',
    });
    t.release();
    expect(await t.answer).toEqual({ status: 'cancelled' });
    await settled();
    expect(t.auth.pendingSecondFactorEmail).toBe('b@example.test');
    expect(t.items.get(KEY)).toContain('refresh-b');
    expect(t.ended).not.toContain(sessionOf('b').access_token);
  });

  test('is not sent once a sign-out came before the challenge', async () => {
    const { held, release } = gate();
    const t = build(null, {
      ...anyone,
      ...pendingA,
      '/factors/f-1/challenge': async () => {
        await held;
        return json({ id: 'c-1', type: 'totp', expires_at: now() + 300 });
      },
    });
    await t.auth.start();
    await t.auth.passwordLogin('a@example.test', 'pw');
    const answer = t.auth.verifySecondFactor('654321');
    await until(() => t.requests.includes('/factors/f-1/challenge'));
    await t.auth.signOut();
    release();
    expect(await answer).toEqual({ status: 'cancelled' });
    expect(t.requests).not.toContain(verify);
  });

  test('ends the session when it becomes due while the app is open', async () => {
    const t = build(sessionOf('a'), { ...anyone, ...pendingA });
    await t.auth.start();
    expect(t.auth.currentUser?.id).toBe('a');
    await t.client.refreshSession();
    expect(t.users.at(-1)).toBeNull();
    expect(t.auth.pendingSecondFactorEmail).toBeNull();
    await until(() => t.requests.includes(logout));
    await until(() => !t.items.has(KEY));
  }, 20_000);
});

describe('starting the app', () => {
  test('refuses a stored session whose token is of another account', async () => {
    const mixed = {
      ...sessionOf('a'),
      access_token: sessionOf('b').access_token,
    };
    const t = build(mixed, anyone);
    await t.auth.start();
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    await until(() => !t.items.has(KEY));
  });

  test('never opens an account whose renewal is refused', async () => {
    const t = build(expired(sessionOf('a')), {
      ...anyone,
      [refresh]: () =>
        json({ code: 'refresh_token_not_found', msg: 'gone' }, 400),
    });
    await t.auth.start();
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    expect(t.items.has(KEY)).toBe(false);
  });

  test('ends the session when its renewal is of another account', async () => {
    const t = build(expired(sessionOf('a')), {
      ...anyone,
      [refresh]: () => json(sessionOf('b')),
    });
    await t.auth.start();
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    await until(() => !t.items.has(KEY));
  });

  test('ends the session when the renewed token is of another account', async () => {
    const t = build(expired(sessionOf('a')), {
      ...anyone,
      [refresh]: () =>
        json({
          ...sessionOf('a'),
          access_token: sessionOf('b').access_token,
        }),
    });
    await t.auth.start();
    expect(t.auth.currentUser).toBeNull();
    expect(t.opened()).toEqual([]);
    await until(() => !t.items.has(KEY));
  });

  test('stays signed out when the app closed during a sign-out', async () => {
    const t = build(sessionOf('a'), {
      ...anyone,
      [logout]: () => new Promise<Response>(() => {}),
    });
    await t.auth.start();
    void t.auth.signOut();
    await until(() => t.requests.includes(logout));
    const again = build(null, anyone, new Map(t.items));
    await again.auth.start();
    expect(again.auth.currentUser).toBeNull();
    expect(again.requests).toEqual([]);
  });

  test('stays signed out when the app closed before the sign-out was sent', async () => {
    const t = build(sessionOf('a'), anyone);
    await t.auth.start();
    // The phone is still being removed from alerts.
    void t.auth.signOut(() => new Promise<void>(() => {}));
    await settled();
    expect(t.requests).toEqual([]);
    const again = build(null, anyone, new Map(t.items));
    await again.auth.start();
    expect(again.auth.currentUser).toBeNull();
    expect(again.requests).toEqual([]);
  });

  test('opens B when the app closed after B followed A', async () => {
    const t = build(sessionOf('a'), anyone);
    await t.auth.start();
    await t.auth.signOut();
    await t.auth.passwordLogin('b@example.test', 'pw');
    const again = build(null, anyone, new Map(t.items));
    await again.auth.start();
    expect(again.auth.currentUser?.id).toBe('b');
    expect(await again.auth.accessToken()).toContain('.');
  });
});

test('a sign-out keeps its session until the end, but not on the device', async () => {
  const t = build(sessionOf('a'), anyone);
  await t.auth.start();
  const writes = jest.spyOn(t.items, 'set');
  let token: string | null = null;
  const left = await t.auth.signOut(async () => {
    token = await t.auth.accessToken();
    // A renewal at this moment is not stored on the device either.
    await t.client.refreshSession();
  });
  expect(left).toBe(true);
  expect(token).toBe(sessionOf('a').access_token);
  expect(writes).not.toHaveBeenCalled();
  expect(t.items.has(KEY)).toBe(false);
  expect(t.ended).toHaveLength(1);
  expect(t.auth.currentUser).toBeNull();
});

test('a sign-out that finds no stored session is not confirmed', async () => {
  const t = build(sessionOf('a'), anyone);
  await t.auth.start();
  t.items.clear();
  expect(await t.auth.signOut()).toBe(false);
  expect(t.requests).toEqual([]);
  expect(t.auth.currentUser).toBeNull();
});

test('an answer for A that comes after B signed in reaches nobody', async () => {
  const { held, release } = gate();
  const asked: string[] = [];
  const t = build(sessionOf('a'), {
    ...anyone,
    [CHILDREN_PATH]: async (_body, bearer) => {
      const id = bearer === sessionOf('a').access_token ? 'a' : 'b';
      asked.push(id);
      // The late answer says that A's session is gone.
      if (id === 'a') await held;
      return id === 'a' ? json({}, 401) : json({ children: [] });
    },
    [NOTICES_PATH]: () => json({ notices: [] }),
  });
  const session = new AppSession(
    t.auth,
    new ParentApi({
      apiBase: 'https://platform.example.test',
      token: () => t.auth.accessToken(),
      fetch: t.server,
    })
  );
  await session.start();
  const first = session.getSnapshot().controller;
  await until(() => asked.includes('a'));
  await session.signOut();
  expect(session.getSnapshot()).toMatchObject({ user: null, controller: null });
  expect(first?.getSnapshot().children).toEqual([]);
  await t.auth.passwordLogin('b@example.test', 'pw');
  release();
  await settled();
  const state = session.getSnapshot();
  expect(state.user?.id).toBe('b');
  expect(state.controller).not.toBe(first);
  expect(state.controller?.getSnapshot().childrenStatus).toBe('ready');
  expect(first?.getSnapshot()).toMatchObject({ children: [], failure: null });
});
