import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/supabase/next/user', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers({ authorization: 'Bearer fixture' }),
}));

const LOCAL = {
  app: 'https://docs-app.tuturuuu.localhost',
  web: 'https://tuturuuu.localhost',
};
const STAGING = {
  app: 'https://docs-app.tutur3u.com',
  web: 'https://web.tutur3u.com',
};
const PRODUCTION = {
  app: 'https://docs-app.tuturuuu.com',
  web: 'https://tuturuuu.com',
};

/** The origins that receive the one-time token, refresh token and session. */
async function contacted() {
  const upstream = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response('{}', { status: 401 })
  );
  vi.stubGlobal('fetch', upstream);
  const post = (body: object) =>
    new Request('http://localhost/api/auth', {
      method: 'POST',
      body: JSON.stringify(body),
    }) as never;

  const verify = await import('@/app/api/auth/verify-app-token/route');
  await verify.POST(post({ token: 'fixture-one-time' }));
  const refresh = await import('@/app/api/auth/refresh-app-session/route');
  await refresh.POST(post({ refreshToken: 'fixture-refresh' }));
  const { docsApiOptions } = await import('@/lib/docs-api');
  const options = await docsApiOptions();
  await options.fetch?.(`${options.baseUrl}/api/v1/fixture`);

  expect(upstream).toHaveBeenCalledTimes(3);
  return upstream.mock.calls.map(
    ([input]) => new URL(input instanceof Request ? input.url : input).origin
  );
}

beforeEach(() => {
  vi.resetModules();
  for (const name of [
    'VITE_DOCS_APP_NATIVE_PROFILE',
    'INTERNAL_WEB_API_ORIGIN',
    'WEB_APP_URL',
    'NEXT_PUBLIC_WEB_APP_URL',
    'PORTLESS_URL',
  ])
    vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Docs addresses', () => {
  it.each([undefined, 'staging', 'production'])(
    'stay local in the dev server with the %s profile',
    async (profile) => {
      vi.stubEnv('VITE_DOCS_APP_NATIVE_PROFILE', profile);
      vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
      const { BASE_URL, TTR_URL } = await import('./common');
      expect({ app: BASE_URL, web: TTR_URL }).toEqual(LOCAL);
      expect(await contacted()).toEqual([LOCAL.web, LOCAL.web, LOCAL.web]);
    }
  );

  it.each([
    [undefined, STAGING],
    ['staging', STAGING],
    ['production', PRODUCTION],
  ])(
    'come from the %s profile in a build, whatever local settings say',
    async (profile, expected) => {
      vi.stubEnv('VITE_DOCS_APP_NATIVE_PROFILE', profile);
      vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'http://localhost:7803');
      vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', false);
      const { BASE_URL, TTR_URL } = await import('./common');
      expect({ app: BASE_URL, web: TTR_URL }).toEqual(expected);
      expect(await contacted()).toEqual([
        expected.web,
        expected.web,
        expected.web,
      ]);
    }
  );
});
