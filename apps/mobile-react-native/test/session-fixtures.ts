// Synthetic fixtures only. No real accounts, tokens or projects.
import { AuthClient } from '@supabase/auth-js';
import { SupabaseSessionBackend } from '../src/auth/session-backend';
import { SessionStorage } from '../src/auth/session-storage';

export const KEY = 'test-session';
export const now = () => Math.floor(Date.now() / 1000);

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
export const jwt = (claims: object) =>
  `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.c2ln`;

export const user = (extra: object = {}) => ({
  id: 'user-1',
  aud: 'authenticated',
  email: 'p@example.test',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
});

export const stored = (
  expiresAt: number,
  extra: object = {},
  aal = 'aal1',
  /** Every sign-in has its own; a renewal keeps it. */
  sessionId = 's-1'
) => ({
  access_token: jwt({
    sub: 'user-1',
    session_id: sessionId,
    exp: expiresAt,
    aal,
  }),
  refresh_token: 'refresh-1',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: expiresAt,
  user: user(extra),
});

/** The real auth client over in-memory storage and a scripted server. */
export function build(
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

export const offline = async (): Promise<Response> => {
  throw new TypeError('Network request failed');
};
export const answer =
  (body: object, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
