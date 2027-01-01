// The real auth client, request filter and sign-in rules over a scripted
// server. Synthetic accounts only.
import { AuthClient } from '@supabase/auth-js';
import {
  type AccountUser,
  TuturuuuAuthService,
} from '../src/auth/auth-service';
import { providerFetch } from '../src/auth/provider-fetch';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { SessionStorage } from '../src/auth/session-storage';
import { boundedFetch, type Fetch } from '../src/data/request';
import { FakeIdentity } from './fakes';
import { jwt, KEY, now, stored } from './session-fixtures';

const authUrl = 'https://db.example.test/auth/v1';
export const factors = [{ id: 'f-1', status: 'verified', factor_type: 'totp' }];

export const sessionOf = (id: string, extra: object = {}, aal = 'aal1') => {
  const session = stored(now() + 3600, { id, ...extra }, aal);
  return {
    ...session,
    access_token: jwt({
      sub: id,
      session_id: `s-${id}`,
      exp: session.expires_at,
      aal,
    }),
    refresh_token: `refresh-${id}`,
  };
};
export const expired = (session: ReturnType<typeof sessionOf>) => ({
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
  body: Record<string, string>
) => Response | Promise<Response>;

export function build(
  first: object | null,
  routes: Record<string, Answer>,
  /** How long the phone takes to delete the session. */
  removalMs = 0
) {
  const items = new Map<string, string>();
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
  const identity = new FakeIdentity();
  const backend = new SupabaseSessionBackend(client, storage, KEY, 50);
  const auth = new TuturuuuAuthService({
    session: backend,
    apiBase: 'https://platform.example.test',
    locale: 'en',
    fetch: server,
    identity,
    revoke: async () => undefined,
  });
  const users: (AccountUser | null)[] = [];
  auth.onUserChange((user) => users.push(user));
  const opened = () => users.flatMap((user) => (user ? [user.id] : []));
  return { auth, backend, client, identity, items, requests, users, opened };
}

export const refresh = '/token?grant_type=refresh_token';
export const logout = '/logout?scope=local';
export const left: Answer = () => new Response(null, { status: 204 });
export const signInAs =
  (id: string): Answer =>
  () => {
    const { access_token, refresh_token } = sessionOf(id);
    return json({ session: { access_token, refresh_token } });
  };
// The auth client repeats a failed renewal after 200 ms, 400 ms and so on.
export const until = async (ready: () => boolean) => {
  const deadline = Date.now() + 8000;
  while (!ready() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(ready()).toBe(true);
};

export const gate = () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
};
/** Complete under the required-MFA policy, so its renewal would open. */
export const complete = (expiresAt = now() + 3600) => ({
  ...sessionOf('a', {
    factors,
    app_metadata: {
      tuturuuu_required_mfa: { required: true, verifiedAfter: 1 },
    },
  }),
  expires_at: expiresAt,
  access_token: jwt({
    sub: 'a',
    session_id: 's-a',
    exp: expiresAt,
    aal: 'aal2',
    amr: [{ method: 'totp', timestamp: now() - 60 }],
  }),
});
