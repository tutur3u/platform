import { createBrowserClient, createServerClient } from '@supabase/ssr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_SESSION_TOKEN_SOURCES,
  getAppSessionTokenCandidates,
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

describe('app-session credential list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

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
