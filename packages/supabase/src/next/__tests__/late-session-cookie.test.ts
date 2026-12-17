import { stringToBase64URL } from '@supabase/ssr';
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
import { ENDED_SESSIONS_COOKIE_NAME } from '../ended-sessions';
import { updateSession } from '../proxy';
import { createClient } from '../server';

const AUTH_COOKIE = 'sb-test-auth-token';
const ORIGIN = 'https://tuturuuu.com';
const A = '0000000a-0000-4000-8000-000000000000';
const B = '0000000b-0000-4000-8000-000000000000';
const now = () => Math.floor(Date.now() / 1000);
/** A renewal keeps the sign-in time, so the first token of a session sets it. */
const signInTimes = new Map<string, number>();
function startedAt(sessionId: string, issuedAt: number) {
  const time = Math.min(signInTimes.get(sessionId) ?? issuedAt, issuedAt);
  signInTimes.set(sessionId, time);
  return time;
}

function accessToken(sessionId: string, issuedAt: number, expiresAt: number) {
  const part = (value: unknown) => stringToBase64URL(JSON.stringify(value));
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
    amr: [{ method: 'password', timestamp: startedAt(sessionId, issuedAt) }],
    aud: 'authenticated',
    exp: expiresAt,
    iat: issuedAt,
    session_id: sessionId,
    sub: `user-${sessionId[7]}`,
  })}.c2lnbmF0dXJl`;
}

function providerSession(sessionId: string, { expired = false } = {}) {
  const issuedAt = expired ? now() - 7200 : now();
  return {
    access_token: accessToken(sessionId, issuedAt, issuedAt + 3600),
    expires_at: issuedAt + 3600,
    expires_in: expired ? -3600 : 3600,
    refresh_token: `${sessionId}${expired ? '-old' : '-new'}`,
    token_type: 'bearer',
    user: { aud: 'authenticated', id: `user-${sessionId[7]}` },
  };
}

/** One browser: cookies keyed by name and scope, written in arrival order. */
function browser(sessionId: string, options?: { expired?: boolean }) {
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
  const header = () =>
    [...jar.values()].map(({ name, value }) => `${name}=${value}`).join('; ');
  const start = new NextResponse();
  start.cookies.set(
    AUTH_COOKIE,
    `base64-${stringToBase64URL(JSON.stringify(providerSession(sessionId, options)))}`,
    { domain: '.tuturuuu.com', path: '/' }
  );
  receive(start);
  return {
    header,
    receive,
    names: () => [...jar.values()].map(({ name }) => name),
    set: (name: string, value: string) =>
      jar.set(`${name} domain=.tuturuuu.com`, { name, value }),
    /** A page or API request through an app proxy; the answer is held. */
    page: () =>
      updateSession(
        new NextRequest(`${ORIGIN}/page`, {
          headers: { cookie: header(), host: 'tuturuuu.com' },
        })
      ),
    /** The same request to an app released before the list existed. */
    olderAppPage: () =>
      updateSession(
        new NextRequest(`${ORIGIN}/page`, {
          headers: {
            cookie: header().replace(/tuturuuu_ended_sessions=[^;]*/u, 'x=1'),
            host: 'tuturuuu.com',
          },
        })
      ),
    /** A route handler on Web that runs with this browser's cookies. */
    async route(work: (request: Request) => Promise<unknown>) {
      const request = new NextRequest(`${ORIGIN}/api`, {
        headers: { cookie: header(), host: 'tuturuuu.com' },
        method: 'POST',
      });
      const response = new NextResponse();
      scope.headers = request.headers;
      scope.cookies = {
        getAll: () => request.cookies.getAll(),
        set: (name: string, value: string, o: object) => {
          request.cookies.set(name, value);
          response.cookies.set(name, value, o);
        },
      };
      await work(request);
      receive(response);
    },
  };
}

const signOut =
  (options?: { scope: 'global' | 'local' | 'others' }) => async () => {
    const client = await createClient();
    const { error } = await client.auth.signOut(options);
    expect(error).toBeNull();
  };
const switchTo = (sessionId: string) => async (request: Request) => {
  const auth = await createAccountSwitchAuth(request, globalThis.fetch);
  await auth.commit(providerSession(sessionId) as never);
};
const current = async (tab: ReturnType<typeof browser>) =>
  (await tab.page()).claims?.session_id ?? null;

let logout: ReturnType<typeof vi.fn>;
beforeEach(() => {
  signInTimes.clear();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  logout = vi.fn();
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const token = new Headers(init?.headers)
      .get('authorization')
      ?.split('.')[1];
    if (url.pathname.endsWith('/token')) {
      const { refresh_token } = JSON.parse(String(init?.body));
      return Response.json(providerSession(refresh_token.slice(0, 36)));
    }
    if (url.pathname.endsWith('/logout')) {
      return (
        logout(url.searchParams.get('scope')) ??
        new Response(null, { status: 204 })
      );
    }
    if (url.pathname.endsWith('/user')) {
      const { sub } = JSON.parse(atob(token ?? ''));
      return Response.json({ aud: 'authenticated', id: sub });
    }
    throw new Error(`Unexpected provider call ${url.pathname}`);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a renewed session cookie that arrives late', () => {
  it.each(['local', 'global'] as const)(
    'does not sign the user back in after a %s sign-out',
    async (scopeName) => {
      const tab = browser(A, { expired: true });
      const slow = await tab.page();
      expect(slow.claims?.session_id).toBe(A);

      await tab.route(signOut({ scope: scopeName }));
      expect(logout).toHaveBeenCalledWith(scopeName);
      tab.receive(slow.res);
      expect(tab.names()).toContain(AUTH_COOKIE);

      const next = await tab.page();
      expect(next.claims).toBeNull();
      tab.receive(next.res);
      expect(tab.names()).not.toContain(AUTH_COOKIE);
    }
  );

  it('does not sign the user back in when the provider refused the sign-out', async () => {
    const tab = browser(A, { expired: true });
    const slow = await tab.page();
    logout.mockReturnValue(new Response(null, { status: 503 }));
    await tab.route(async () => {
      const client = await createClient();
      expect(
        (await client.auth.signOut({ scope: 'local' })).error
      ).toBeTruthy();
    });
    tab.receive(slow.res);
    expect(await current(tab)).toBeNull();
  });

  it('does not bring back the previous account after a switch', async () => {
    const tab = browser(A, { expired: true });
    const slow = await tab.page();
    await tab.route(switchTo(B));
    expect(await current(tab)).toBe(B);

    tab.receive(slow.res);
    expect(await current(tab)).toBeNull();
  });

  it('does not bring back a session that Web cleared after a failed switch', async () => {
    const tab = browser(A, { expired: true });
    const slow = await tab.page();
    await tab.route(clearAccountSwitchSession);
    tab.receive(slow.res);
    expect(await current(tab)).toBeNull();
  });

  it('is ignored by route handlers that read the cookie without a proxy', async () => {
    const tab = browser(A, { expired: true });
    const slow = await tab.page();
    await tab.route(signOut());
    tab.receive(slow.res);
    await tab.route(async () => {
      const client = await createClient();
      expect((await client.auth.getSession()).data.session).toBeNull();
    });
  });
});

describe('several tabs and app versions in one browser', () => {
  it('never returns to A, whichever tab answers last', async () => {
    const shared = browser(A, { expired: true });
    const firstTab = await shared.page();
    const secondTab = await shared.page();
    await shared.route(switchTo(B));

    shared.receive(firstTab.res);
    expect(await current(shared)).not.toBe(A);
    await shared.route(switchTo(B));
    shared.receive(secondTab.res);
    expect(await current(shared)).not.toBe(A);
  });

  it('refuses both accounts after each of them signed out', async () => {
    const shared = browser(A, { expired: true });
    const lateA = await shared.page();
    await shared.route(switchTo(B));
    const lateB = await shared.page();
    await shared.route(signOut());

    shared.receive(lateA.res);
    expect(await current(shared)).toBeNull();
    const stored = new NextResponse();
    stored.cookies.set(
      AUTH_COOKIE,
      `base64-${stringToBase64URL(JSON.stringify(providerSession(B)))}`,
      { domain: '.tuturuuu.com', path: '/' }
    );
    shared.receive(lateB.res);
    shared.receive(stored);
    expect(await current(shared)).toBeNull();
  });

  it('stays closed in a current app while an older app still accepts the late cookie', async () => {
    const shared = browser(A, { expired: true });
    const late = await shared.page();
    await shared.route(signOut());
    shared.receive(late.res);

    const older = await shared.olderAppPage();
    expect(older.claims?.session_id).toBe(A);
    shared.receive(older.res);
    expect(await current(shared)).toBeNull();
  });

  it('keeps the list when an older app writes the session cookie', async () => {
    const shared = browser(B);
    await shared.route(switchTo(A));
    const older = await shared.olderAppPage();
    shared.receive(older.res);
    expect(shared.names()).toContain(ENDED_SESSIONS_COOKIE_NAME);
    expect(await current(shared)).toBe(A);
  });
});

describe('sessions that did not end', () => {
  it('lets the user switch back to an account', async () => {
    const tab = browser(A);
    await tab.route(switchTo(B));
    await tab.route(switchTo(A));
    expect(await current(tab)).toBe(A);
  });

  it('accepts a new sign-in after a sign-out', async () => {
    const tab = browser(A);
    await tab.route(signOut());
    await tab.route(async () => {
      const client = await createClient();
      await client.auth.setSession(providerSession(B));
    });
    expect(await current(tab)).toBe(B);
  });

  it('accepts a new sign-in right after twenty-one quick sign-outs', async () => {
    const tab = browser(A, { expired: true });
    const late = await tab.page();
    const signIn = (sessionId: string) =>
      tab.route(async () => {
        const client = await createClient();
        await client.auth.setSession(providerSession(sessionId));
      });
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ['Date'] });
    try {
      await tab.route(signOut());
      for (let n = 1; n <= 20; n += 1) {
        vi.setSystemTime(start + n * 1000);
        const next = `000000c0-0000-4000-8000-${String(n).padStart(12, '0')}`;
        await signIn(next);
        expect(await current(tab)).toBe(next);
        await tab.route(signOut());
      }
      vi.setSystemTime(start + 21_000);
      await signIn(B);
      expect(await current(tab)).toBe(B);
      tab.receive(late.res);
      expect(await current(tab)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps this browser signed in when only other devices sign out', async () => {
    const tab = browser(A);
    await tab.route(signOut({ scope: 'others' }));
    expect(tab.names()).not.toContain(ENDED_SESSIONS_COOKIE_NAME);
    expect(await current(tab)).toBe(A);
  });

  it('keeps this browser signed in after a password change', async () => {
    const tab = browser(A);
    await tab.route(async () => {
      const client = await createClient();
      const { error } = await client.auth.updateUser({ password: 'changed' });
      expect(error).toBeNull();
    });
    expect(tab.names()).not.toContain(ENDED_SESSIONS_COOKIE_NAME);
    expect(await current(tab)).toBe(A);
  });

  it.each([
    '',
    'garbage',
    `${A}`,
    `${B}_abc`,
    `${A}_abc.garbage`,
    'cutoff_zzzzzzzz',
  ])('keeps the user signed in when the list is %j', async (list) => {
    const tab = browser(A);
    tab.set(ENDED_SESSIONS_COOKIE_NAME, list);
    expect(await current(tab)).toBe(A);
  });
});

it('refuses an ended session that only the verified token names', async () => {
  const tab = browser(A);
  await tab.route(signOut());
  // The cookie names another session, but its refresh token renews A.
  const stored = providerSession(B, { expired: true });
  tab.set(
    AUTH_COOKIE,
    `base64-${stringToBase64URL(
      JSON.stringify({ ...stored, refresh_token: `${A}-old` })
    )}`
  );
  const next = await tab.page();
  expect(next.claims).toBeNull();
  tab.receive(next.res);
  expect(tab.names()).not.toContain(AUTH_COOKIE);
});
