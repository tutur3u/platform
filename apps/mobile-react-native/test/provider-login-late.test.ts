// A stopped provider sign-in opens nothing, however late its answers come.
// Synthetic values only.
import { PASSWORD_LOGIN_PATH } from '../src/auth/auth-service';
import {
  expectClosed,
  hold,
  setup,
  token,
  until,
} from './provider-login-fixtures';
import { KEY } from './session-fixtures';

describe('late answers', () => {
  const stops = [
    ['a cancel', (t: ReturnType<typeof setup>) => t.auth.cancelProviderLogin()],
    ['a sign-out', (t: ReturnType<typeof setup>) => t.auth.signOut()],
  ] as const;

  test.each(stops)('the provider’s after %s', async (_name, stop) => {
    const t = setup();
    t.identity.next = null;
    const login = t.auth.providerLogin('google');
    await stop(t);
    expect(t.identity.cancels).toBe(1);
    t.identity.waiting[0]?.(token());
    expect(await login).toEqual({ status: 'cancelled' });
    expect(t.sent).toEqual([]);
    expectClosed(t);
  });

  test.each(stops)('the platform’s after %s', async (_name, stop) => {
    const t = setup();
    const release = hold(t.platform);
    const login = t.auth.providerLogin('google');
    await until(() => t.sent.length === 1);
    await stop(t);
    release();
    expect(await login).toEqual({ status: 'cancelled' });
    expect(t.requests.some((url) => url.includes('/token'))).toBe(false);
    expectClosed(t);
  });

  test.each(stops)('the auth server’s after %s', async (_name, stop) => {
    const t = setup();
    const release = hold(t.gate);
    const login = t.auth.providerLogin('google');
    await until(() => t.requests.some((url) => url.includes('/token')));
    const stopped = stop(t);
    release();
    expect(await login).toEqual({ status: 'cancelled' });
    await stopped;
    expectClosed(t);
    expect(t.requests.filter((url) => url.includes('/token'))).toHaveLength(1);
  });

  test('a session that opened too late is revoked', async () => {
    const t = setup();
    const release = hold(t.gate);
    const login = t.auth.providerLogin('google');
    await until(() => t.requests.length === 1);
    t.auth.cancelProviderLogin();
    release();
    await login;
    expect(t.requests.at(-1)).toContain('/logout');
  });

  test('another sign-in wins over the earlier provider', async () => {
    const t = setup();
    t.identity.next = null;
    const first = t.auth.providerLogin('google');
    expect((await t.auth.passwordLogin('p@example.test', 'pw')).status).toBe(
      'ok'
    );
    t.identity.waiting[0]?.(token());
    expect(await first).toEqual({ status: 'cancelled' });
    expect(t.sent.map(({ path }) => path)).toEqual([PASSWORD_LOGIN_PATH]);
    expect(t.auth.currentUser).not.toBeNull();
  });

  test('a new attempt works while the stopped one still ends', async () => {
    const t = setup();
    const release = hold(t.gate);
    const first = t.auth.providerLogin('google');
    await until(() => t.requests.length === 1);
    t.auth.cancelProviderLogin();
    const second = t.auth.providerLogin('apple');
    release();
    expect(await first).toEqual({ status: 'cancelled' });
    expect(await second).toEqual({ status: 'ok' });
    expect(t.auth.currentUser?.id).toBe('user-1');
    expect(t.items.has(KEY)).toBe(true);
  });
});

test('a second attempt does not start while one runs', async () => {
  const t = setup();
  t.identity.next = null;
  const first = t.auth.providerLogin('google');
  expect(await t.auth.providerLogin('apple')).toEqual({ status: 'cancelled' });
  expect(t.identity.requested).toEqual(['google']);
  t.identity.waiting[0]?.(token());
  expect(await first).toEqual({ status: 'ok' });
  // The lock ends with the attempt.
  t.identity.next = { outcome: 'cancelled' };
  await t.auth.providerLogin('apple');
  expect(t.identity.requested).toEqual(['google', 'apple']);
});
