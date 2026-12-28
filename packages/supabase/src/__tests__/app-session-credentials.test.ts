import { createBrowserClient, createServerClient } from '@supabase/ssr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_SESSION_TOKEN_SOURCES,
  getAppSessionTokenCandidates,
  getUnclearCredentialCookieNames,
  hasUnclearCredential,
  readBearerToken,
  readCookieHeader,
  requestCarriesAppSessionCredential,
  WEB_APP_SESSION_COOKIE_NAME,
} from '../app-session-credentials';
import { createClient, isAppSessionIsolatedClient } from '../next/server';
import { createRequestClient } from '../request/server';

vi.mock('@supabase/ssr', () => ({
  createBrowserClient: vi.fn(() => ({ auth: {}, from: vi.fn() })),
  createServerClient: vi.fn(() => ({ auth: {}, from: vi.fn() })),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [{ name: 'sb-127-auth-token', value: 'cookie-session' }],
    set: () => {},
  }),
  headers: async () => new Headers(),
}));

const TOKEN = 'ttr_app_header.payload.signature';
const KEY_NAME = 'sb-project-auth-token';
const SUPABASE_COOKIE = 'sb-127-auth-token=cookie-session';

function cookieSources() {
  return APP_SESSION_TOKEN_SOURCES.flatMap((source) =>
    source.kind === 'cookie' ? [source.name] : []
  );
}

function withHeaders(init: Record<string, string>) {
  return { headers: new Headers(init) };
}

const REQUESTS = [
  withHeaders({}),
  withHeaders({ cookie: SUPABASE_COOKIE }),
  withHeaders({ authorization: `Bearer ${TOKEN}` }),
  withHeaders({ authorization: `bearer ${TOKEN}` }),
  withHeaders({ authorization: 'Bearer sb-user-jwt' }),
  withHeaders({ cookie: `${WEB_APP_SESSION_COOKIE_NAME}=${TOKEN}` }),
  withHeaders({ cookie: `${WEB_APP_SESSION_COOKIE_NAME}=garbage` }),
  withHeaders({ cookie: `tuturuuu_app_session=${TOKEN}` }),
  withHeaders({ cookie: `tuturuuu_app_session=%E0%A4%A` }),
  {
    cookies: { get: () => ({ value: TOKEN }) },
    headers: new Headers(),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('app-session credential list', () => {
  it('lists the bearer, then the web and app-session cookies', () => {
    expect(APP_SESSION_TOKEN_SOURCES).toEqual([
      { kind: 'bearer' },
      { kind: 'cookie', name: 'tuturuuu_web_app_session' },
      { kind: 'cookie', name: 'tuturuuu_app_session' },
    ]);
  });

  it.each(REQUESTS.map((request, index) => [index, request] as const))(
    'isolates every request it can resolve to a token (case %i)',
    (_, request) => {
      expect(
        getAppSessionTokenCandidates(request).length === 0 ||
          requestCarriesAppSessionCredential(request)
      ).toBe(true);
    }
  );

  it.each(cookieSources())(
    'createClient isolates a %s token sent beside a Supabase cookie',
    async (cookieName) => {
      const client = await createClient(
        withHeaders({ cookie: `${cookieName}=${TOKEN}; ${SUPABASE_COOKIE}` })
      );

      expect(createServerClient).not.toHaveBeenCalled();
      expect(createBrowserClient).toHaveBeenCalledWith(
        'http://127.0.0.1:54321',
        'sb_publishable_test',
        expect.objectContaining({
          global: { headers: { Authorization: 'Bearer sb_publishable_test' } },
        })
      );
      expect(isAppSessionIsolatedClient(client)).toBe(true);
    }
  );

  it.each(cookieSources())(
    'createRequestClient isolates a %s token sent beside a Supabase cookie',
    async (cookieName) => {
      await createRequestClient(
        withHeaders({ cookie: `${cookieName}=${TOKEN}; ${SUPABASE_COOKIE}` })
      );

      expect(createServerClient).not.toHaveBeenCalled();
    }
  );

  it('keeps the Supabase session client when no app credential is sent', async () => {
    const client = await createClient(withHeaders({ cookie: SUPABASE_COOKIE }));

    expect(createServerClient).toHaveBeenCalledTimes(1);
    expect(isAppSessionIsolatedClient(client)).toBe(false);
  });
});

describe('one reading of every credential', () => {
  // A header holds one byte per character, so some of these cannot reach a
  // `Headers` object. The reading does not depend on that.
  const holding = (values: Record<string, string>) => ({
    headers: { get: (name: string) => values[name.toLowerCase()] ?? null },
  });
  const spaces = ['\u00a0', '\u2003', '\ufeff', '\v', '\f', '\t'];
  const tokens = [TOKEN, 'eyJhbGciOiJIUzI1NiJ9.e30.c2ln'];

  it.each(['Bearer', 'bearer', 'BEARER'])('reads a %s token', (scheme) => {
    for (const token of tokens) {
      const request = holding({ authorization: `${scheme} ${token}` });
      expect(readBearerToken(request.headers)).toBe(token);
      expect(hasUnclearCredential(request.headers)).toBe(false);
    }
  });

  it.each([
    undefined,
    '',
    'x',
    'ttr_key',
    'Bearer',
    'Basic eDp5',
    'Bearertoken',
  ])('has no Bearer token in %s', (authorization) => {
    const { headers } = holding(authorization ? { authorization } : {});
    expect(readBearerToken(headers)).toBeNull();
    expect(hasUnclearCredential(headers)).toBe(false);
  });

  it.each(
    spaces.map((space) => [`U+${space.charCodeAt(0).toString(16)}`, space])
  )('reads no token next to the character %s', async (_label, space) => {
    for (const token of tokens)
      for (const authorization of [
        `Bearer ${token}${space}`,
        `Bearer ${space}${token}`,
        `Bearer${space}${token}`,
        `${space}Bearer ${token}`,
        `Bearer ${token}${space}${token}`,
      ]) {
        vi.clearAllMocks();
        const request = holding({ authorization });
        expect(readBearerToken(request.headers)).toBeNull();
        expect(hasUnclearCredential(request.headers)).toBe(true);
        expect(getAppSessionTokenCandidates(request)).toEqual([]);
        await createClient(request as Parameters<typeof createClient>[0]);
        await createRequestClient(
          request as Parameters<typeof createRequestClient>[0]
        );
        expect(
          JSON.stringify([
            vi.mocked(createServerClient).mock.calls,
            vi.mocked(createBrowserClient).mock.calls,
          ])
        ).not.toContain(token);
      }
  });

  it.each([
    'tuturuuu_app_session=a',
    'a=1; tuturuuu_app_session=a',
    'a=1;tuturuuu_app_session=a',
    'sb-project-auth-token=base64-e30; other=%',
    'sb-project-auth-token.0=base64-e30; sb-project-auth-token.1=e30',
    'sb-project-auth-token=%7B%22a%22%3A1%7D',
    'tuturuuu_app_session=a; tuturuuu_app_session=b',
    'other=\u00a0; b\t=1',
  ])('accepts the cookie header %s', (cookie) => {
    expect(hasUnclearCredential(holding({ cookie }).headers)).toBe(false);
  });

  it.each([
    ...['tuturuuu_app_session', 'tuturuuu_web_app_session', KEY_NAME].flatMap(
      (name) => [
        `a=1;\t${name}=x`,
        `a=1; \u00a0${name}=x`,
        `${name}\t=x`,
        `${name} =x`,
        `${name}=x\u00a0`,
        `${name}=%E0%A4%A`,
      ]
    ),
    `${KEY_NAME}={"access_token":"a%62"}`,
    `${KEY_NAME}.0=%`,
  ])('refuses the cookie header %j', (cookie) => {
    expect(hasUnclearCredential(holding({ cookie }).headers)).toBe(true);
  });

  it.each([
    ['tuturuuu_app_session=a; theme=%', []],
    [`${KEY_NAME}=%; tuturuuu_app_session=a; theme=dark`, [KEY_NAME]],
    [`tuturuuu_app_session=%; ${KEY_NAME}=a`, ['tuturuuu_app_session']],
    // One part of the session is of no use without the others.
    [`${KEY_NAME}.0=a; ${KEY_NAME}.1=%`, [`${KEY_NAME}.0`, `${KEY_NAME}.1`]],
    [`\t${KEY_NAME}=a`, [KEY_NAME]],
  ])('names the session cookies to drop in %j', (cookie, names) => {
    expect(
      getUnclearCredentialCookieNames(holding({ cookie }).headers)
    ).toEqual(names);
  });

  it('reads cookies as the framework does', () => {
    expect(
      Object.fromEntries(
        readCookieHeader('a=1; b=%20x; a=2; bad=%; =y; \tc=3; none')
      )
    ).toEqual({ a: '2', b: ' x', '\tc': '3' });
    expect(readCookieHeader(null).size).toBe(0);
  });
});
