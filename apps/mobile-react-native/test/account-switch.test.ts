// The real auth client, request filter and sign-in rules over a scripted
// server. Synthetic accounts only.
import { AuthClient, AuthRefreshDiscardedError } from '@supabase/auth-js';
import {
  type AccountUser,
  PASSWORD_LOGIN_PATH,
  TuturuuuAuthService,
} from '../src/auth/auth-service';
import { providerFetch } from '../src/auth/provider-fetch';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { SessionStorage } from '../src/auth/session-storage';
import { boundedFetch, type Fetch } from '../src/data/request';
import { FakeIdentity } from './fakes';
import { jwt, KEY, now, stored } from './session-fixtures';

const authUrl = 'https://db.example.test/auth/v1';
const factors = [{ id: 'f-1', status: 'verified', factor_type: 'totp' }];

const sessionOf = (id: string, extra: object = {}, aal = 'aal1') => {
  const session = stored(now() + 3600, { id, ...extra }, aal);
  return {
    ...session,
    access_token: jwt({ sub: id, exp: session.expires_at, aal }),
    refresh_token: `refresh-${id}`,
  };
};
const expired = (session: ReturnType<typeof sessionOf>) => ({
  ...session,
  expires_at: now() - 10,
});
const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

type Answer = (body: Record<string, string>) => Response | Promise<Response>;

function build(first: object | null, routes: Record<string, Answer>) {
  const items = new Map<string, string>();
  if (first) items.set(KEY, JSON.stringify(first));
  const storage = new SessionStorage({
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  });
  const requests: string[] = [];
  const server: Fetch = async (url, init) => {
    const path = url.replace(authUrl, '').replace(/^https:\/\/[^/]+/, '');
    requests.push(path);
    const answer = routes[path];
    if (!answer) return json({ msg: 'synthetic' }, 404);
    return answer(JSON.parse(String(init.body ?? '{}')));
  };
  const client = new AuthClient({
    url: authUrl,
    storage,
    storageKey: KEY,
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    fetch: boundedFetch(providerFetch(authUrl, server)),
  });
  const auth = new TuturuuuAuthService({
    session: new SupabaseSessionBackend(client, storage, KEY, 50),
    apiBase: 'https://platform.example.test',
    locale: 'en',
    fetch: server,
    identity: new FakeIdentity(),
    revoke: async () => undefined,
  });
  const users: (AccountUser | null)[] = [];
  auth.onUserChange((user) => users.push(user));
  return { auth, client, items, requests, users };
}

const refresh = '/token?grant_type=refresh_token';
const logout = '/logout?scope=local';
const left: Answer = () => new Response(null, { status: 204 });
const signInAs =
  (id: string): Answer =>
  () => {
    const { access_token, refresh_token } = sessionOf(id);
    return json({ session: { access_token, refresh_token } });
  };
// The auth client repeats a failed renewal after 200 ms, 400 ms and so on.
const until = async (ready: () => boolean) => {
  const deadline = Date.now() + 8000;
  while (!ready() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(ready()).toBe(true);
};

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
