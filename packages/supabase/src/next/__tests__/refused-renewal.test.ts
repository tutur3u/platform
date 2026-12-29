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

import { toAccessOnlyCookies } from '../access-only-session';
import { updateSession } from '../proxy';
import { createClient } from '../server';
import { isSessionRenewalDue } from '../session-renewal';

// The real client runs here: only the auth server's answers are stand-ins.
const URL_BASE = 'https://test.supabase.co';
const COOKIE = 'sb-test-auth-token';
const seconds = () => Math.floor(Date.now() / 1000);

function sessionEnding(left: number, refresh_token = 'refresh') {
  const part = (value: unknown) => stringToBase64URL(JSON.stringify(value));
  const claims = {
    exp: seconds() + left,
    iat: seconds() + left - 3600,
    session_id: 'session',
    sub: 'actor',
  };
  return {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}.c2ln`,
    expires_at: claims.exp,
    expires_in: 3600,
    refresh_token,
    token_type: 'bearer',
    user: { aud: 'authenticated', id: 'actor' },
  };
}
const stored = (session: object) =>
  `base64-${stringToBase64URL(JSON.stringify(session))}`;
const read = (value = '') =>
  JSON.parse(Buffer.from(value.slice(7), 'base64url').toString());

function pageRequest(session: object) {
  return new NextRequest('https://tuturuuu.com/page', {
    headers: { cookie: `${COOKIE}=${stored(session)}`, host: 'tuturuuu.com' },
  });
}

/** A handler behind the proxy; answers with what it sends to the browser. */
async function handler(
  request: NextRequest,
  work: (client: Awaited<ReturnType<typeof createClient>>) => Promise<unknown>
) {
  const response = new NextResponse();
  scope.headers = request.headers;
  scope.cookies = {
    getAll: () => request.cookies.getAll(),
    set: (name: string, value: string, options: object) =>
      response.cookies.set(name, value, options),
  };
  await work(await createClient());
  return response.cookies.getAll().map(({ name }) => name);
}

let renewal: { body: object; status: number };
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_BASE);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/token'))
      return Response.json(renewal.body, { status: renewal.status });
    if (!url.pathname.endsWith('/user'))
      throw new Error(`Unexpected call ${url.pathname}`);
    const token = new Headers(init?.headers).get('authorization') ?? '';
    const { exp } = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()
    );
    const user = { aud: 'authenticated', id: 'actor' };
    return exp > seconds()
      ? Response.json(
          init?.method === 'PUT' ? { ...user, updated_at: 'now' } : user
        )
      : Response.json({ code: 'bad_jwt', msg: 'expired' }, { status: 403 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const refused = {
  body: { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' },
  status: 400,
};
const limited = {
  body: { code: 'over_request_rate_limit', msg: 'Too many requests' },
  status: 429,
};

describe('a session whose renewal is refused', () => {
  it.each([
    ['the refresh token is not accepted, 60 s left', refused, 60],
    ['the refresh token is not accepted, 5 min left', refused, 300],
    ['too many renewals, 60 s left', limited, 60],
    ['too many renewals, 5 min left', limited, 300],
  ])('works until it ends: %s', async (_name, answer, left) => {
    renewal = answer;
    const request = pageRequest(sessionEnding(left));
    const { claims, res } = await updateSession(request);
    expect(claims?.sub).toBe('actor');
    // The browser keeps the session it has.
    expect(res.cookies.get(COOKIE)).toBeUndefined();

    const sent = await handler(request, async (client) => {
      const { data, error } = await client.auth.getUser();
      expect(error).toBeNull();
      expect(data.user?.id).toBe('actor');
    });
    expect(sent).toEqual([]);
  });

  it('stays in the browser when too many renewals come after its end', async () => {
    renewal = limited;
    const request = pageRequest(sessionEnding(-60));
    const { claims, res } = await updateSession(request);
    expect(claims).toBeNull();
    expect(res.cookies.get(COOKIE)).toBeUndefined();
    // Still due, so an API answers "try again" and not "signed out".
    expect(isSessionRenewalDue(read(request.cookies.get(COOKIE)?.value))).toBe(
      true
    );

    renewal = { body: sessionEnding(3600, 'next'), status: 200 };
    const later = await updateSession(pageRequest(sessionEnding(-60)));
    expect(later.claims?.sub).toBe('actor');
    expect(read(later.res.cookies.get(COOKIE)?.value).refresh_token).toBe(
      'next'
    );
  });

  it('leaves the browser once it ended and the refresh token is not accepted', async () => {
    renewal = refused;
    const { claims, res } = await updateSession(
      pageRequest(sessionEnding(-60))
    );
    expect(claims).toBeNull();
    expect(res.cookies.get(COOKIE)?.value).toBe('');
  });
});

describe('a password or email change', () => {
  it('never replaces the browser session with one it cannot renew', async () => {
    renewal = refused;
    const request = pageRequest(sessionEnding(300));
    await updateSession(request);
    expect(read(request.cookies.get(COOKIE)?.value).refresh_token).toBe('');

    const password = await handler(request, async (client) => {
      const { error } = await client.auth.updateUser({ password: 'new' });
      expect(error).toBeNull();
    });
    expect(password).toEqual([]);

    // The confirmation link still needs its own cookie.
    const email = await handler(request, async (client) => {
      const { error } = await client.auth.updateUser({ email: 'a@b.test' });
      expect(error).toBeNull();
    });
    expect(email).not.toContain(COOKIE);
    expect(email.some((name) => name.includes('code-verifier'))).toBe(true);
  });

  it('saves a complete session as before', async () => {
    const names = await handler(
      pageRequest(sessionEnding(3600)),
      async (client) => {
        const { error } = await client.auth.updateUser({
          data: { theme: 'dark' },
        });
        expect(error).toBeNull();
      }
    );
    expect(names).toEqual([COOKIE]);
  });
});

describe('toAccessOnlyCookies', () => {
  it('joins the parts of a session and leaves other cookies alone', () => {
    const value = stored(sessionEnding(3600));
    const cookies = toAccessOnlyCookies(
      [
        { name: `${COOKIE}.0`, value: value.slice(0, 40) },
        { name: `${COOKIE}.1`, value: value.slice(40) },
        { name: 'theme', value: 'dark' },
      ],
      URL_BASE
    );
    expect(cookies?.map(({ name }) => name)).toEqual(['theme', COOKIE]);
    expect(read(cookies?.[1]?.value)).toMatchObject({
      expires_at: 0,
      refresh_token: '',
    });
  });

  it('has nothing to do without a refresh token', () => {
    expect(toAccessOnlyCookies([], URL_BASE)).toBeNull();
    expect(
      toAccessOnlyCookies(
        [{ name: COOKIE, value: stored(sessionEnding(3600, '')) }],
        URL_BASE
      )
    ).toBeNull();
  });
});
