import { ENDED_SESSIONS_COOKIE_NAME } from '../../../supabase/src/next/ended-sessions';
import { updateSession } from '@tuturuuu/supabase/next/proxy';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENDED_SESSIONS_COOKIE_NAME as MOUNT_COOKIE_NAME } from '../core/mount-isolation';
import { createBridgeHandler } from './handler';

// One browser signs out on an app mounted on tuturuuu.com, then receives a
// renewed session cookie late. Every request runs through the whole handler,
// with the shared session reader in the app's proxy.
const AUTH_COOKIE = 'sb-test-auth-token';
const A = '0000000a-0000-4000-8000-000000000000';
const COOKIE_SCOPE = 'Domain=.tuturuuu.com; Path=/; Secure; SameSite=Lax';

const encode = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');

function sessionCookie(sessionId: string) {
  const iat = Math.floor(Date.now() / 1000);
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    amr: [{ method: 'password', timestamp: iat }],
    aud: 'authenticated',
    exp: iat + 3600,
    iat,
    session_id: sessionId,
    sub: 'user',
  })}.c2lnbmF0dXJl`;
  const value = encode({
    access_token: token,
    expires_at: iat + 3600,
    refresh_token: 'refresh-fixture',
    token_type: 'bearer',
    user: { id: 'user' },
  });
  return `${AUTH_COOKIE}=base64-${value}`;
}

function browser() {
  const jar = new Map<string, string>();
  const receive = (setCookies: string[]) => {
    for (const header of setCookies) {
      const pair = header.split(';')[0] ?? '';
      const name = pair.slice(0, pair.indexOf('='));
      if (/;\s*max-age=0(?:;|$)/iu.test(header)) jar.delete(name);
      else jar.set(name, pair);
    }
  };
  return { header: () => [...jar.values()].join('; '), jar, receive };
}

function mountedApp(isolation?: { ownedCookies: string[] }) {
  const handle = createBridgeHandler<
    Record<string, never>,
    { waitUntil(work: Promise<unknown>): void }
  >({
    mounts: {
      app: 'drive',
      basePath: '/drive',
      isolation,
      mountHosts: ['tuturuuu.com'],
      rootHosts: ['drive.tuturuuu.com'],
      unknownHost: 'reject',
    },
    assets: () => undefined,
    centralApiOrigin: () => 'https://tuturuuu.com',
    proxy: async (request) => {
      if (request.nextUrl.pathname === '/api/auth/logout')
        return NextResponse.next();
      const { claims, res } = await updateSession(request as never);
      return (claims
        ? res
        : NextResponse.json({}, { status: 401 })) as unknown as NextResponse;
    },
    start: {
      fetch: async () =>
        new Response('page', {
          headers: {
            'set-cookie': `${ENDED_SESSIONS_COOKIE_NAME}=; ${COOKIE_SCOPE}; Max-Age=0`,
          },
        }),
    },
  });
  return (path: string, cookie: string, method = 'GET') =>
    handle(
      new Request(`https://tuturuuu.com/drive${path}`, {
        headers: { cookie, origin: 'https://tuturuuu.com' },
        method,
      }),
      {},
      { waitUntil: () => {} }
    );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/user'))
      return Response.json({ aud: 'authenticated', id: 'user' });
    if (url.href !== 'https://tuturuuu.com/api/auth/logout')
      throw new Error(`Unexpected call to ${url.href}`);
    const ended = `${A}_${Math.floor(Date.now() / 1000).toString(36)}`;
    return new Response('{}', {
      headers: [
        ['set-cookie', `${AUTH_COOKIE}=; Path=/; Max-Age=0`],
        [
          'set-cookie',
          `${ENDED_SESSIONS_COOKIE_NAME}=${ended}; ${COOKIE_SCOPE}; HttpOnly`,
        ],
      ],
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('names the cookie that the session reader uses', () => {
  expect(MOUNT_COOKIE_NAME).toBe(ENDED_SESSIONS_COOKIE_NAME);
});

describe.each([
  ['an isolated mount', { ownedCookies: ['NEXT_LOCALE'] }],
  ['a mount without isolation', undefined],
])('a sign-out on %s', (_, isolation) => {
  it('is not undone by a renewed session cookie that arrives late', async () => {
    const request = mountedApp(isolation);
    const tab = browser();
    const session = sessionCookie(A);
    tab.receive([session]);
    const page = await request('/files', tab.header());
    expect(page.status).toBe(200);
    tab.receive(page.headers.getSetCookie());

    const logout = await request('/api/auth/logout', tab.header(), 'POST');
    expect(logout.status).toBe(200);
    expect(logout.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(
        /^tuturuuu_ended_sessions=.*Domain=\.tuturuuu\.com; Path=\/; Secure; SameSite=Lax; HttpOnly$/u
      )
    );
    tab.receive(logout.headers.getSetCookie());
    expect([...tab.jar.keys()]).toEqual([ENDED_SESSIONS_COOKIE_NAME]);

    tab.receive([session]);
    expect((await request('/files', tab.header())).status).toBe(401);
  });

  it('keeps the list out of the reach of app code', async () => {
    const response = await mountedApp(isolation)('/files', sessionCookie(A));
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().join()).not.toContain(
      ENDED_SESSIONS_COOKIE_NAME
    );
  });
});

it('refuses an isolation policy that claims the list', () => {
  expect(() =>
    mountedApp({ ownedCookies: [ENDED_SESSIONS_COOKIE_NAME] })
  ).toThrow('cannot own a session cookie');
});
