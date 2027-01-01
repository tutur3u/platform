// A session that arrives after its sign-in was stopped ends at the server, and
// only that one. Synthetic values only.
import { revokeSession } from '../src/auth/revoke-session';
import { json } from './fakes';
import { expectClosed, hold, setup, until } from './provider-login-fixtures';
import { jwt, KEY, now } from './session-fixtures';

type Setup = ReturnType<typeof setup>;
type Way = 'provider' | 'password';

const late = jwt({ sub: 'user-1', session_id: 's-late', exp: now() + 3600 });
const lateAnswer = (accessToken: string) => () =>
  json({
    success: true,
    session: { access_token: accessToken, refresh_token: 'refresh-late' },
  });
const signIn = (t: Setup, way: Way) =>
  way === 'provider'
    ? t.auth.providerLogin('google')
    : t.auth.passwordLogin('p@example.test', 'pw');

/** A sign-in whose platform answer waits for `release`. */
async function startLate(t: Setup, way: Way, accessToken = late) {
  t.answers[way] = lateAnswer(accessToken);
  const release = hold(t.platform);
  const login = signIn(t, way);
  await until(() => t.sent.length === 1);
  t.platform.wait = null;
  return { login, release };
}

const bearers = (t: Setup) =>
  t.revoked.map(({ init }) => new Headers(init.headers).get('Authorization'));

const cancel = (t: Setup) => t.auth.cancelProviderLogin();
const signOut = (t: Setup) => t.auth.signOut();

test.each([
  ['provider', 'a cancel', cancel],
  ['provider', 'a sign-out', signOut],
  ['password', 'a sign-out', signOut],
] as const)('a %s session after %s ends', async (way, _name, stop) => {
  const t = setup();
  const { login, release } = await startLate(t, way);
  await stop(t);
  release();
  expect(await login).toEqual({ status: 'cancelled' });
  expect(t.revoked.map(({ url, init }) => [init.method, url])).toEqual([
    ['POST', 'https://db.example.test/auth/v1/logout?scope=local'],
  ]);
  expect(bearers(t)).toEqual([`Bearer ${late}`]);
  expectClosed(t);
});

const ways = [
  ['provider', 'password'],
  ['password', 'provider'],
] as const;

test.each(ways)('a late %s session leaves a newer %s one', async (old, way) => {
  const t = setup();
  const { login, release } = await startLate(t, old);
  expect(await signIn(t, way)).toEqual({ status: 'ok' });
  const open = t.backend.currentSession;
  const kept = t.items.get(KEY);
  const users = t.users.length;
  release();
  expect(await login).toEqual({ status: 'cancelled' });
  expect(bearers(t)).toEqual([`Bearer ${late}`]);
  expect(open).not.toBeNull();
  expect(t.backend.currentSession).toBe(open);
  expect(t.items.get(KEY)).toBe(kept);
  expect(t.users).toHaveLength(users);
  // Nor did the auth client end its own session.
  expect(t.requests.some((url) => url.includes('/logout'))).toBe(false);
});

test('an answer that carries the open session does not end it', async () => {
  const t = setup();
  const same = jwt({ sub: 'user-1', session_id: 's-1', exp: now() + 60 });
  const { login, release } = await startLate(t, 'provider', same);
  await signIn(t, 'password');
  release();
  expect(await login).toEqual({ status: 'cancelled' });
  expect(t.revoked).toEqual([]);
  expect(t.auth.currentUser?.id).toBe('user-1');
});

test('a session stopped while it opens, or before, ends', async () => {
  const t = setup();
  const release = hold(t.gate);
  t.answers.provider = lateAnswer(late);
  const first = t.auth.providerLogin('google');
  await until(() => t.requests.length === 1);
  t.auth.cancelProviderLogin();
  // Waits for the first one, and is stopped before its own exchange.
  const waiting = jwt({ sub: 'user-1', session_id: 's-waiting' });
  t.answers.provider = lateAnswer(waiting);
  const second = t.auth.providerLogin('google');
  await until(() => t.sent.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 5));
  t.auth.cancelProviderLogin();
  release();
  expect(await first).toEqual({ status: 'cancelled' });
  expect(await second).toEqual({ status: 'cancelled' });
  expect(t.requests.filter((url) => url.includes('/token'))).toHaveLength(1);
  expect(bearers(t)).toEqual([`Bearer ${late}`, `Bearer ${waiting}`]);
  expectClosed(t);
});

const never = () => new Promise<Response>(() => {});
test.each([
  ['refused', async () => new Response('{}', { status: 500 })],
  ['no longer known', async () => new Response('{}', { status: 403 })],
  ['unreachable', () => Promise.reject(new TypeError('Network failed'))],
  ['never answered', never],
])('a sign-out that is %s changes nothing', async (_name, answer) => {
  const logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => {})
  );
  const t = setup();
  t.revocation.answer = answer;
  const { login, release } = await startLate(t, 'provider');
  expect(await signIn(t, 'password')).toEqual({ status: 'ok' });
  const open = t.backend.currentSession;
  release();
  expect(await login).toEqual({ status: 'cancelled' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(t.revoked).toHaveLength(1);
  expect(t.backend.currentSession).toBe(open);
  expect(t.auth.currentUser?.id).toBe('user-1');
  expect([...t.items.values()].join()).not.toContain(late);
  for (const log of logs) {
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  }
});

test('a sign-in that nobody stopped ends no session', async () => {
  const t = setup();
  expect(await signIn(t, 'provider')).toEqual({ status: 'ok' });
  t.session.access_token = jwt({ sub: 'user-1', session_id: 's-2' });
  expect(await signIn(t, 'password')).toEqual({ status: 'ok' });
  expect(t.revoked).toEqual([]);
});

test('the request is given up after its limit', async () => {
  let signal: AbortSignal | null | undefined;
  const revoke = revokeSession(
    'https://db.example.test/auth/v1',
    'publishable',
    (_url, init) => {
      signal = init.signal;
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    },
    10
  );
  await expect(revoke(late)).rejects.toThrow('offline');
  expect(signal?.aborted).toBe(true);
});
