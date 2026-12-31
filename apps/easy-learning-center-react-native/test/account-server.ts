// The real auth client and sign-in rules over a scripted server. Synthetic
// accounts only.
import { AuthClient } from '@supabase/auth-js';
import {
  authEndpoints,
  type ParentUser,
  TuturuuuAuthService,
} from '../src/auth/auth-service';
import { revokeSession } from '../src/auth/revoke-session';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { SessionStorage } from '../src/auth/session-storage';
import { boundedFetch, type Fetch } from '../src/data/request';

export const KEY = 'test-session';
const authUrl = 'https://db.example.test/auth/v1';
export const LOGIN = authEndpoints.passwordLogin;
export const refresh = '/token?grant_type=refresh_token';
export const logout = '/logout?scope=local';
export const verify = '/factors/f-1/verify';
export const factors = [{ id: 'f-1', status: 'verified', factor_type: 'totp' }];
export const now = () => Math.floor(Date.now() / 1000);

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
export const jwt = (claims: object) =>
  `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.c2ln`;

/** The same for a whole test file, so that equal sessions have equal tokens. */
const expiresAt = now() + 3600;

export const sessionOf = (id: string, extra: object = {}, aal = 'aal1') => {
  return {
    access_token: jwt({ sub: id, session_id: `s-${id}`, exp: expiresAt, aal }),
    refresh_token: `refresh-${id}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
    user: {
      id,
      aud: 'authenticated',
      email: `${id}@example.test`,
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01T00:00:00Z',
      ...extra,
    },
  };
};
type StoredSession = ReturnType<typeof sessionOf>;
export const expired = (session: StoredSession): StoredSession => ({
  ...session,
  expires_at: now() - 10,
});
export const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const pause = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
export const settled = () => pause(30);

export type Answer = (
  body: Record<string, string>,
  bearer: string | null
) => Response | Promise<Response>;

/** `items` is what the phone keeps when the app closes. */
export function build(
  first: object | null,
  routes: Record<string, Answer>,
  items = new Map<string, string>(),
  /** How long the phone takes to delete the session. */
  removalMs = 0
) {
  if (first) items.set(KEY, JSON.stringify(first));
  const storage = new SessionStorage({
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => {
      items.delete(key);
      if (removalMs && key === KEY) await pause(removalMs);
    },
  });
  const requests: string[] = [];
  /** Tokens of the sessions the server was asked to end. */
  const ended: (string | null)[] = [];
  const server: Fetch = async (url, init) => {
    const path = url.replace(authUrl, '').replace(/^https:\/\/[^/]+/, '');
    requests.push(path);
    const bearer = new Headers(init.headers)
      .get('Authorization')
      ?.replace('Bearer ', '');
    if (path === logout) ended.push(bearer ?? null);
    const answer = routes[path];
    if (!answer) return json({ msg: 'synthetic' }, 404);
    return answer(JSON.parse(String(init.body ?? '{}')), bearer ?? null);
  };
  const client = new AuthClient({
    url: authUrl,
    storage,
    storageKey: KEY,
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    fetch: boundedFetch(server),
  });
  const backend = new SupabaseSessionBackend(client, storage, KEY, 50);
  const auth = new TuturuuuAuthService({
    session: backend,
    revoke: revokeSession(authUrl, 'synthetic', server),
    apiBase: 'https://platform.example.test',
    locale: 'en',
    platform: 'ios',
    fetch: server,
  });
  const users: (ParentUser | null)[] = [];
  auth.onUserChange((user) => users.push(user));
  const opened = () => users.flatMap((user) => (user ? [user.id] : []));
  return {
    auth,
    backend,
    client,
    items,
    requests,
    ended,
    users,
    opened,
    server,
  };
}

export const left: Answer = () => new Response(null, { status: 204 });
export const signInAs =
  (id: string): Answer =>
  () => {
    const { access_token, refresh_token } = sessionOf(id);
    return json({ session: { access_token, refresh_token } });
  };
/** Answers sign-in and renewal for whichever account asks. */
export const anyone: Record<string, Answer> = {
  [LOGIN]: ({ email }) => signInAs(email!.split('@')[0]!)({}, null),
  [refresh]: ({ refresh_token }) =>
    json(sessionOf(refresh_token!.replace('refresh-', ''))),
  [logout]: left,
};
export const gate = () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
};
// The auth client repeats a failed renewal after 200 ms, 400 ms and so on.
export const until = async (ready: () => boolean) => {
  const deadline = Date.now() + 8000;
  while (!ready() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(ready()).toBe(true);
};

const policy = {
  factors,
  app_metadata: {
    tuturuuu_required_mfa: { required: true, verifiedAfter: 1 },
  },
};
/** Complete under the required-MFA policy, so its renewal would open the app. */
export const complete = () => {
  const session = sessionOf('a', policy, 'aal2');
  const claims = {
    sub: 'a',
    session_id: 's-a',
    exp: session.expires_at,
    aal: 'aal2',
    amr: [{ method: 'totp', timestamp: now() - 60 }],
  };
  return { ...session, access_token: jwt(claims) };
};
/** The same session, expired, as after some time without the app. */
export const outdated = () => {
  const session = expired(complete());
  const claims = {
    sub: 'a',
    session_id: 's-a',
    exp: now() - 10,
    aal: 'aal2',
  };
  return { ...session, access_token: jwt(claims) };
};
