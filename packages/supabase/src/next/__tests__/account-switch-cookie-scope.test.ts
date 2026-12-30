import { stringToBase64URL } from '@supabase/ssr';
import type { Session } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scope = vi.hoisted(() => ({
  cookies: null as unknown,
  headers: new Headers(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => scope.cookies,
  headers: async () => scope.headers,
}));

import {
  clearAccountSwitchSession,
  createAccountSwitchAuth,
} from '../account-switch-auth';
import { updateSession } from '../proxy';
import { createClient } from '../server';

const AUTH_COOKIE = 'sb-test-auth-token';
const PUBLIC = 'https://tuturuuu.com';
const PROXIED = 'http://0.0.0.0:7803';
const A = '0000000a-0000-4000-8000-000000000000';
const B = '0000000b-0000-4000-8000-000000000000';
const C = '0000000c-0000-4000-8000-000000000000';

function session(sessionId: string, metadataSize = 0) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const id = `user-${sessionId[7]}`;
  const part = (value: unknown) => stringToBase64URL(JSON.stringify(value));
  return {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
      amr: [{ method: 'password', timestamp: issuedAt }],
      aud: 'authenticated',
      exp: issuedAt + 3600,
      iat: issuedAt,
      session_id: sessionId,
      sub: id,
      user_metadata: { note: 'x'.repeat(metadataSize) },
    })}.c2lnbmF0dXJl`,
    expires_at: issuedAt + 3600,
    expires_in: 3600,
    refresh_token: `${sessionId}-refresh`,
    token_type: 'bearer',
    user: { aud: 'authenticated', id },
  } as unknown as Session;
}

/**
 * One browser on tuturuuu.com. It keeps one cookie per name and domain and
 * sends the older cookie first. `internalUrl` is the URL a route handler sees.
 */
function browser(internalUrl: string) {
  const jar = new Map<string, { name: string; value: string }>();
  const receive = (response: Response) => {
    for (const header of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = header.split(';');
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(pair.indexOf('=') + 1);
      const domain = attributes.find((a) => /^\s*domain=/iu.test(a)) ?? 'host';
      const key = `${name} ${domain.trim().toLowerCase()}`;
      if (attributes.some((a) => /^\s*max-age=0$/iu.test(a))) jar.delete(key);
      else jar.set(key, { name, value });
    }
  };
  const headers = () => ({
    cookie: [...jar.values()]
      .map(({ name, value }) => `${name}=${value}`)
      .join('; '),
    host: 'tuturuuu.com',
  });
  return {
    cookies: () => [...jar.keys()].filter((key) => key.startsWith(AUTH_COOKIE)),
    /** Keeps a chunk of an earlier, larger session next to the current one. */
    leaveChunk: (index: number) =>
      jar.set(`${AUTH_COOKIE}.${index} domain=.tuturuuu.com`, {
        name: `${AUTH_COOKIE}.${index}`,
        value: 'leftover',
      }),
    async route(work: (request: Request) => Promise<unknown>) {
      const request = new NextRequest(`${internalUrl}/api`, {
        headers: headers(),
        method: 'POST',
      });
      // Like the real response, this one keeps the last cookie of each name.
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
      receive(response);
    },
    async current() {
      const answer = await updateSession(
        new NextRequest(`${PUBLIC}/personal`, { headers: headers() })
      );
      receive(answer.res);
      return answer.claims?.session_id ?? null;
    },
  };
}

const signIn = (value: Session) => async () => {
  const client = await createClient();
  expect((await client.auth.setSession(value)).error).toBeNull();
};
const switchTo = (value: Session) => async (request: Request) => {
  await (await createAccountSwitchAuth(request)).commit(value);
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.pathname.endsWith('/user'))
      throw new Error(`Unexpected provider call ${url.pathname}`);
    const token = new Headers(init?.headers)
      .get('authorization')
      ?.split('.')[1];
    const { sub } = JSON.parse(atob(token ?? ''));
    return Response.json({ aud: 'authenticated', id: sub });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ['the public URL', PUBLIC],
  ['an internal URL behind a proxy', PROXIED],
])('when a route handler sees %s', (_label, internalUrl) => {
  it.each([
    ['one cookie to one cookie', 0, 0],
    ['one cookie to several chunks', 0, 4000],
    ['several chunks to one cookie', 4000, 0],
    ['many chunks to fewer chunks', 6000, 3000],
    ['a few chunks to more chunks', 3000, 6000],
  ])(
    'leaves only the second account after a switch from %s',
    async (_sizes, first, second) => {
      const tab = browser(internalUrl);
      await tab.route(signIn(session(A, first)));
      expect(tab.cookies().length > 1).toBe(first > 0);
      expect(await tab.current()).toBe(A);

      await tab.route(switchTo(session(B, second)));

      const stored = tab.cookies();
      expect(stored.length > 1).toBe(second > 0);
      expect(stored.every((key) => key.endsWith('domain=.tuturuuu.com'))).toBe(
        true
      );
      expect(await tab.current()).toBe(B);
      expect(await tab.current()).toBe(B);
    }
  );

  it('keeps the chosen account through switches between three accounts', async () => {
    const tab = browser(internalUrl);
    await tab.route(signIn(session(A, 6000)));
    for (const [id, size] of [
      [B, 0],
      [C, 3000],
      [A, 6000],
      [C, 0],
      [B, 3000],
    ] as const) {
      await tab.route(switchTo(session(id, size)));
      const stored = tab.cookies().length;
      expect(await tab.current()).toBe(id);
      expect(tab.cookies()).toHaveLength(stored);
    }
  });

  it.each([0, 3000, 6000])(
    'lets a user with a leftover chunk sign in again (size %i)',
    async (size) => {
      const tab = browser(internalUrl);
      await tab.route(signIn(session(B, 3000)));
      tab.leaveChunk(tab.cookies().length);
      expect(await tab.current()).toBeNull();

      await tab.route(signIn(session(C, size)));
      expect(await tab.current()).toBe(C);
    }
  );

  it('lets a user sign in over a leftover chunk without a page load', async () => {
    const tab = browser(internalUrl);
    await tab.route(signIn(session(B, 3000)));
    tab.leaveChunk(tab.cookies().length);
    await tab.route(signIn(session(C, 0)));
    expect(await tab.current()).toBe(C);
  });

  it.each([0, 4000])(
    'removes the stored session when no account is left (size %i)',
    async (size) => {
      const tab = browser(internalUrl);
      await tab.route(signIn(session(A, size)));
      await tab.route(clearAccountSwitchSession);
      expect(tab.cookies()).toEqual([]);
      expect(await tab.current()).toBeNull();
    }
  );
});

it('ignores a forwarded host that is not configured', async () => {
  const set = vi.fn();
  scope.cookies = { getAll: () => [{ name: AUTH_COOKIE, value: 'x' }], set };
  await clearAccountSwitchSession(
    new Request(`${PROXIED}/api`, {
      headers: { host: 'preview.example', 'x-forwarded-host': 'tuturuuu.com' },
    })
  );
  expect(set).toHaveBeenCalledWith(
    AUTH_COOKIE,
    '',
    expect.not.objectContaining({ domain: expect.anything() })
  );
});
