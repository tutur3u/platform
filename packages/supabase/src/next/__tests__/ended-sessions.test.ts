import { describe, expect, it, vi } from 'vitest';
import {
  endedSessionsCookieOptions,
  isEndedSession,
  parseEndedSessions,
  readCookieValueSession,
  recordEndedSessions,
  toSessionIdentity,
  updateEndedSessions,
} from '../ended-sessions';

const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const session = (
  n: number,
  issuedAt: number | null = null,
  startedAt: number | null = null
) => ({ id: id(n), issuedAt, startedAt });
const NOW = 1_790_000_000;

describe('ended sessions list', () => {
  it('records an ended session once and forgets one that is active again', () => {
    const first = updateEndedSessions(
      parseEndedSessions(undefined),
      { ended: session(1) },
      NOW
    );
    const list = parseEndedSessions(first);
    expect(isEndedSession(list, session(1))).toBe(true);
    expect(isEndedSession(list, session(2))).toBe(false);

    const back = updateEndedSessions(
      list,
      { active: session(1), ended: session(2) },
      NOW + 5
    );
    expect(isEndedSession(parseEndedSessions(back), session(1))).toBe(false);
    expect(isEndedSession(parseEndedSessions(back), session(2))).toBe(true);
  });

  it('never ends the session that stays active', () => {
    expect(
      updateEndedSessions(
        parseEndedSessions(undefined),
        { active: session(1), ended: session(1) },
        NOW
      )
    ).toBeNull();
  });

  it.each([
    undefined,
    null,
    '',
    'garbage',
    '%%%',
    `${id(1)}`,
    `${id(1)}_`,
    `${id(1)}_!`,
    'cutoff_',
    'cutoff_-1',
    `${'x'.repeat(5000)}.${id(1)}_abc`,
  ])('ends no session when the list is %j', (value) => {
    expect(isEndedSession(parseEndedSessions(value), session(1, NOW))).toBe(
      false
    );
  });

  it.each([
    ['an unreadable part', `${id(1)}_abc.nonsense`],
    ['an unreadable time', `${id(1)}_abc.${id(2)}_?`],
    ['an extra field', `${id(1)}_abc_def`],
    ['an empty part', `${id(1)}_abc..${id(2)}_abc`],
    ['a cutoff in the wrong place', `${id(1)}_abc.cutoff_abc`],
    ['a cutoff in the future', `cutoff_zzzzzzzz.${id(1)}_abc`],
    ['an entry in the future', `${id(1)}_${(NOW + 60).toString(36)}`],
    [
      'too many entries',
      Array(21)
        .fill(`${id(1)}_abc`)
        .join('.'),
    ],
  ])('treats a list with %s as missing', (_, value) => {
    expect(parseEndedSessions(value, NOW)).toEqual({ cutoff: 0, entries: [] });
  });

  it('signs out more, never less, when the list is full', () => {
    const start = (n: number) => NOW + n * 1000;
    let value: string | null = null;
    for (let n = 1; n <= 25; n += 1)
      value = updateEndedSessions(
        parseEndedSessions(value, start(n)),
        { ended: session(n, start(n) + 60, start(n)) },
        start(n) + 100
      );
    expect(value?.length).toBeLessThan(1024);
    const list = parseEndedSessions(value, NOW + 30_000);
    expect(list.entries).toHaveLength(20);
    expect(list.cutoff).toBe(start(5));
    // The five oldest lost their own entry. Renewing them moves only `iat`.
    for (let n = 1; n <= 25; n += 1)
      expect(isEndedSession(list, session(n, NOW + 900_000, start(n)))).toBe(
        true
      );
    expect(isEndedSession(list, session(99, NOW + 900_000, start(5)))).toBe(
      true
    );
    expect(isEndedSession(list, session(99, NOW + 900_000, null))).toBe(true);
  });

  it('accepts a new sign-in at once, also when the list fills in one second', () => {
    let value: string | null = null;
    for (let n = 1; n <= 21; n += 1)
      value = updateEndedSessions(
        parseEndedSessions(value, NOW),
        { ended: session(n, NOW, n === 1 ? NOW - 1 : NOW) },
        NOW
      );
    const list = parseEndedSessions(value, NOW);
    expect(list.cutoff).toBe(NOW - 1);
    expect(isEndedSession(list, session(99, NOW, NOW))).toBe(false);
    expect(isEndedSession(list, session(1, NOW, NOW - 1))).toBe(true);
  });

  it('reads the sign-in time, which a renewal and MFA do not move', () => {
    const claims = {
      amr: [
        { method: 'totp', timestamp: NOW + 50 },
        { method: 'password', timestamp: NOW },
      ],
      iat: NOW + 7200,
      session_id: id(1),
    };
    expect(toSessionIdentity(claims)).toEqual(session(1, NOW + 7200, NOW));
    for (const amr of [undefined, [], ['pwd'], [null], 'pwd'])
      expect(toSessionIdentity({ ...claims, amr })?.startedAt).toBeNull();
  });

  it.each([NOW + 0.5, -1, Number.NaN, String(NOW)])(
    'writes a readable list for a token with the time %j',
    (time) => {
      const ended = toSessionIdentity({
        amr: [{ method: 'password', timestamp: time }],
        iat: time,
        session_id: id(1),
      });
      const value = updateEndedSessions(
        parseEndedSessions(undefined),
        { ended },
        NOW
      );
      expect(isEndedSession(parseEndedSessions(value, NOW), ended)).toBe(true);
    }
  );

  it('is scoped like the session cookie and hidden from script', () => {
    expect(
      endedSessionsCookieOptions({
        domain: '.tuturuuu.com',
        path: '/',
        secure: true,
      })
    ).toEqual({
      domain: '.tuturuuu.com',
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 400,
      path: '/',
      sameSite: 'lax',
      secure: true,
    });
  });

  it('ignores claims and cookies that name no session', () => {
    expect(toSessionIdentity({ sub: 'user' })).toBeNull();
    expect(toSessionIdentity({ session_id: 'not-an-id' })).toBeNull();
    expect(readCookieValueSession('base64-@@@')).toBeNull();
    expect(readCookieValueSession('{"access_token":1}')).toBeNull();
  });
});

describe('recordEndedSessions', () => {
  const setup = (error: unknown = null) => {
    const update = vi.fn();
    const auth = {
      signOut: vi.fn(async () => ({ error })),
    };
    recordEndedSessions(auth, { currentSession: () => session(1), update });
    return {
      auth: auth as { signOut: (o?: object) => Promise<unknown> },
      update,
    };
  };

  it.each([undefined, { scope: 'local' }, { scope: 'global' }])(
    'records the session that signOut(%j) ended',
    async (options) => {
      const { auth, update } = setup();
      await auth.signOut(options);
      expect(update).toHaveBeenCalledExactlyOnceWith({ ended: session(1) });
    }
  );

  it('records nothing when only other devices sign out', async () => {
    const { auth, update } = setup();
    await auth.signOut({ scope: 'others' });
    expect(update).not.toHaveBeenCalled();
  });

  it('records the session when the provider answers with an error', async () => {
    const { auth, update } = setup(new Error('unavailable'));
    expect(await auth.signOut()).toHaveProperty('error.message', 'unavailable');
    expect(update).toHaveBeenCalledExactlyOnceWith({ ended: session(1) });
  });

  it('records the session when the sign-out throws', async () => {
    const update = vi.fn();
    const failing = {
      signOut: async () => {
        throw new Error('network');
      },
    };
    recordEndedSessions(failing, { currentSession: () => session(1), update });
    await expect(failing.signOut()).rejects.toThrow('network');
    expect(update).toHaveBeenCalledExactlyOnceWith({ ended: session(1) });
  });
});
