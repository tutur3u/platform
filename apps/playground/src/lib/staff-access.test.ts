import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlaygroundAccess } from './staff-access';

const SUPABASE_URL = 'https://projectref.supabase.co';
const COOKIE = 'sb-projectref-auth-token';

const base64Url = (value: string) =>
  Buffer.from(value, 'utf8').toString('base64url');

function jwt(claims: Record<string, unknown>) {
  return [
    base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    base64Url(JSON.stringify(claims)),
    'signature',
  ].join('.');
}

/** A central session whose access token expired an hour ago. */
function expiredSessionCookie() {
  const now = Math.floor(Date.now() / 1000);
  const session = {
    access_token: jwt({
      sub: 'staff-user',
      exp: now - 3600,
      iat: now - 7200,
      aud: 'authenticated',
      role: 'authenticated',
      session_id: 'session-1',
    }),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now - 3600,
    refresh_token: 'central-refresh-token',
    user: {
      id: 'staff-user',
      aud: 'authenticated',
      email: 'staff@tuturuuu.com',
    },
  };
  return `${COOKIE}=base64-${base64Url(JSON.stringify(session))}`;
}

const calls: string[] = [];
const fetchSpy: typeof globalThis.fetch = async (input) => {
  const url =
    typeof input === 'string'
      ? input
      : ((input as Request).url ?? String(input));
  calls.push(url);
  if (url.includes('/auth/v1/token'))
    // A refresh would succeed and rotate the central refresh token.
    return Response.json({
      access_token: jwt({ sub: 'staff-user', exp: Date.now() / 1000 + 3600 }),
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token: 'rotated-refresh-token',
      user: { id: 'staff-user', aud: 'authenticated' },
    });
  return Response.json({ message: 'not found' }, { status: 404 });
};

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test');
});
afterEach(() => vi.unstubAllEnvs());

describe('Playground staff gate session', () => {
  it.each([
    'https://tuturuuu.com/playground',
    'https://playground.tuturuuu.com/',
  ])('never refreshes an expired central session at %s', async (url) => {
    const request = new Request(url, {
      headers: { cookie: `${expiredSessionCookie()}; NEXT_LOCALE=en` },
    });
    const access = await getPlaygroundAccess(request, fetchSpy);
    expect(calls.filter((call) => call.includes('/auth/v1/token'))).toEqual([]);
    expect(access).toEqual({ ok: false, status: 401 });
  });
});
