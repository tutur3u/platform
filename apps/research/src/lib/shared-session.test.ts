import '@tuturuuu/start-bridge/request-context';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SUPABASE_URL = 'https://researchref.supabase.test';
const ACTOR = {
  id: '6f1d7c1e-0b55-4c84-9a52-0c3a1d6c2e11',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'staff@example.invalid',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-12-01T00:00:00.000Z',
};

function base64Url(value: string) {
  return Buffer.from(value).toString('base64url');
}

/** An HS256-shaped access token; Supabase Auth verifies it over the network. */
function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    base64Url(
      JSON.stringify({
        sub: ACTOR.id,
        aud: 'authenticated',
        role: 'authenticated',
        email: ACTOR.email,
        iat: now,
        exp: now + 3600,
      })
    ),
    base64Url('signature'),
  ].join('.');
}

/** The shared-origin central session cookie Web sets on tuturuuu.com. */
function sessionCookie(token: string) {
  const session = {
    access_token: token,
    refresh_token: 'refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: ACTOR,
  };
  return `sb-researchref-auth-token=base64-${base64Url(JSON.stringify(session))}`;
}

const authFetch = vi.fn<typeof fetch>();
let token = '';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  token = accessToken();
  authFetch.mockReset();
  authFetch.mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(
      input instanceof Request ? input.headers : init?.headers
    );
    if (
      url.origin === SUPABASE_URL &&
      url.pathname === '/auth/v1/user' &&
      headers.get('authorization') === `Bearer ${token}`
    ) {
      return Response.json(ACTOR);
    }
    return Response.json({ message: 'unexpected request' }, { status: 401 });
  });
  vi.stubGlobal('fetch', authFetch);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function readActor(cookie: string | null) {
  const { readResearchUser } = await import('./access.server');
  const headers = new Headers();
  if (cookie) headers.set('cookie', cookie);
  const request = new Request('https://tuturuuu.com/research/en', { headers });
  return withBridgeRequest({ request, appBase: '/research' }, () =>
    readResearchUser()
  );
}

describe("G1: getSatelliteAppSessionUser('research')", () => {
  it('resolves the shared-session actor with no app-session token present', async () => {
    const cookie = sessionCookie(token);
    expect(cookie).not.toMatch(/tuturuuu_(?:web_)?app_session/u);
    const actor = await readActor(cookie);
    expect(actor?.id).toBe(ACTOR.id);
    expect(actor?.email).toBe(ACTOR.email);
    const verified = authFetch.mock.calls.some(([input]) =>
      String(input instanceof Request ? input.url : input).endsWith(
        '/auth/v1/user'
      )
    );
    expect(verified).toBe(true);
  });

  it('resolves no actor without the shared session', async () => {
    await expect(readActor(null)).resolves.toBeNull();
  });

  it('resolves no actor when Supabase Auth rejects the session', async () => {
    authFetch.mockImplementation(async () =>
      Response.json({ message: 'invalid JWT' }, { status: 401 })
    );
    await expect(readActor(sessionCookie(token))).resolves.toBeNull();
  });
});
