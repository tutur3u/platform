import type { Session } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccountSwitchAuth, createClient } from '../server';

const scope = vi.hoisted(() => ({
  cookies: {} as unknown,
  headers: new Headers(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => scope.cookies,
  headers: async () => scope.headers,
}));

const ORIGIN = 'https://tuturuuu.com';
const DEVICE = '00000000-0000-4000-8000-0000000000dd';
const DEVICE_COOKIE = `v1.${DEVICE}.secret.signature`;
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

/** What the auth server and the saved-account table say. */
const server = {
  active: null as string | null,
  deviceDown: false,
  ended: new Set<string>(),
  lookups: 0,
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

function session(id: string, size: number) {
  const issuedAt = Math.floor(Date.now() / 1000);
  return {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
      amr: [{ method: 'password', timestamp: issuedAt }],
      exp: issuedAt + 3600,
      iat: issuedAt,
      session_id: id,
      sub: id,
      user_metadata: { note: 'x'.repeat(size) },
    })}.c2lnbmF0dXJl`,
    expires_at: issuedAt + 3600,
    expires_in: 3600,
    refresh_token: `${id}-refresh`,
    token_type: 'bearer',
    user: { aud: 'authenticated', id },
  } as unknown as Session;
}

/** One browser. An answer changes it only when it arrives. */
function browser(device = true) {
  const jar = new Map<string, string>();
  if (device) jar.set('tuturuuu_web_account_device', DEVICE_COOKIE);
  return {
    auth: () => [...jar].filter(([name]) => name.startsWith('sb-')).map(String),
    /** Sends a request with today's cookies; the result delivers the answer. */
    async send(work: (request: Request) => Promise<unknown>) {
      const request = new NextRequest(`${ORIGIN}/api`, {
        headers: {
          cookie: [...jar].map((pair) => pair.join('=')).join('; '),
          host: 'tuturuuu.com',
        },
      });
      const response = new NextResponse();
      scope.headers = request.headers;
      scope.cookies = {
        getAll: () => request.cookies.getAll(),
        set: (name: string, value: string, options: object) => {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        },
      };
      await work(request);
      return () => {
        for (const { name, value, maxAge } of response.cookies.getAll())
          if (maxAge === 0) jar.delete(name);
          else jar.set(name, value);
      };
    },
  };
}

const signIn = (value: Session) => async () => {
  expect(
    (await (await createClient()).auth.setSession(value)).error
  ).toBeNull();
};
const switchTo = (value: Session) => async (request: Request) =>
  (await createAccountSwitchAuth(request)).commit(value);
const read = async () => {
  const { data } = await (await createClient()).auth.getUser();
  expect(data.user).toBeNull();
};

beforeEach(() => {
  Object.assign(server, {
    active: A,
    deviceDown: false,
    ended: new Set<string>(),
    lookups: 0,
  });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret');
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/web_account_devices')) {
      server.lookups += 1;
      expect(url.searchParams.get('id')).toBe(`in.(${DEVICE})`);
      return server.deviceDown
        ? Response.json({ message: 'unavailable' }, { status: 503 })
        : Response.json([{ active_user_id: server.active }]);
    }
    const token = new Headers(init?.headers)
      .get('authorization')
      ?.split('.')[1];
    const { sub } = JSON.parse(atob(token ?? ''));
    if (server.ended.has(sub))
      return Response.json(
        { code: 403, error_code: 'session_not_found' },
        { status: 403 }
      );
    if (url.pathname.endsWith('/logout')) {
      server.ended.add(sub);
      return new Response(null, { status: 204 });
    }
    return Response.json({ aud: 'authenticated', id: sub });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('an answer for an ended session that arrives late', () => {
  it.each([
    ['one cookie', 0],
    ['several cookies', 4000],
  ])('leaves the next account in place (%s)', async (_label, size) => {
    const tab = browser();
    (await tab.send(signIn(session(A, size))))();

    // The next account is recorded and installed, and then A's session ends.
    // Only the answers cross: the read left the browser with A's cookies.
    const oldCookies = tab.auth();
    server.active = B;
    server.ended.add(A);
    const late = await tab.send(read);
    server.ended.delete(A);
    const switched = await tab.send(switchTo(session(B, size)));
    switched();
    const next = tab.auth();
    expect(next).not.toEqual(oldCookies);
    late();

    expect(tab.auth()).toEqual(next);
    expect(server.lookups).toBe(1);
  });
});

describe('an ended session is still removed', () => {
  it.each([
    ['when the browser stays on that account', A, false, true],
    ['when the device has no active account', null, false, true],
    ['when the device cannot be read', B, true, true],
    ['without saved accounts', B, false, false],
  ])('%s', async (_label, active, deviceDown, device) => {
    const tab = browser(device);
    (await tab.send(signIn(session(A, 4000))))();
    Object.assign(server, { active, deviceDown });
    server.ended.add(A);
    expect(tab.auth()).not.toEqual([]);

    (await tab.send(read))();

    expect(tab.auth()).toEqual([]);
  });

  it('by a sign-out, whatever account the device lists', async () => {
    const tab = browser();
    (await tab.send(signIn(session(A, 0))))();
    server.active = B;

    (
      await tab.send(async () => {
        await (await createClient()).auth.signOut({ scope: 'local' });
      })
    )();

    expect(tab.auth()).toEqual([]);
    expect(server.lookups).toBe(0);
  });
});
