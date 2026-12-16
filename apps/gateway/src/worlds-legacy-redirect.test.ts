import { describe, expect, it } from 'vitest';
import { handleSubdomainRedirect } from './subdomain-redirect';

const navigation = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };
const HSTS = 'max-age=63072000';

/**
 * Mind and Hive consolidate into Worlds and have no Worker of their own, so
 * their legacy hosts reach the redirect Worker without an APP_<APP> binding.
 */
describe.each([
  ['mind', '/worlds/mind', 'hive'],
  ['hive', '/worlds/labs', 'mind'],
])('%s legacy host without its retired Worker', (app, base, other) => {
  const key = `${app.toUpperCase()}_LEGACY_REDIRECT_STATUS`;
  const unbound = (status?: string) => ({
    SUBDOMAIN_REDIRECT_APPS: 'apps,mind,hive',
    ...(status === undefined ? {} : { [key]: status }),
  });
  const send = (path: string, init: RequestInit, status = '301') =>
    handleSubdomainRedirect(
      new Request(`https://${app}.tuturuuu.com${path}`, init),
      unbound(status)
    );

  it.each([
    [undefined, 302],
    ['', 302],
    ['  ', 302],
    ['307', 307],
    ['302', 307],
    ['invalid', 307],
    ['301', 301],
  ] as const)(
    'redirects navigations with status %j as %i',
    async (status, expected) => {
      const response = await handleSubdomainRedirect(
        new Request(`https://${app}.tuturuuu.com/boards?a=1&a=2`, {
          headers: navigation,
        }),
        unbound(status)
      );
      expect(response.status).toBe(expected);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com${base}/boards?a=1&a=2`
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('strict-transport-security')).toBe(HSTS);
    }
  );

  it.each([
    ['/', ''],
    ['///', ''],
    ['/boards/', '/boards'],
    ['/en', ''],
    ['/en/', ''],
    ['/en/personal?ref=a', '/personal?ref=a'],
    ['/en//personal', '/personal'],
    ['/vi/personal', '/vi/personal'],
    ['//boards//b1?x=%2F', '/boards/b1?x=%2F'],
  ])('maps %s to the base%s in one hop', async (path, suffix) => {
    for (const method of ['GET', 'HEAD']) {
      const response = await send(path, { method, headers: navigation });
      expect(response.status).toBe(301);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com${base}${suffix}`
      );
    }
  });

  it('redirects an HTML navigation without Fetch Metadata', async () => {
    const response = await send('/boards', {
      headers: { accept: 'text/html' },
    });
    expect(response.status).toBe(301);
  });

  it.each([
    '//evil.example/',
    '/\\evil.example/',
    '/%2F%5Cevil.example/',
    '/a%0D%0Ab',
  ])('keeps %s anchored on the Worlds base', async (path) => {
    const response = await send(path, { headers: navigation });
    const location = response.headers.get('location') ?? '';
    expect(location.startsWith(`https://tuturuuu.com${base}`)).toBe(true);
    expect(new URL(location).host).toBe('tuturuuu.com');
  });

  it.each([
    ['machine path', '/api/build-info', { headers: navigation }],
    ['doubled machine path', '//api/build-info', { headers: navigation }],
    ['backslash machine path', '/\\api/build-info', { headers: navigation }],
    ['doubled verify-token', '//verify-token?token=s', { headers: navigation }],
    ['localized auth', '/en//auth/callback', { headers: navigation }],
    ['asset', '/assets/app.js', { headers: navigation }],
    ['fetch', '/boards', { headers: { accept: '*/*' } }],
    [
      'cors fetch',
      '/boards',
      { headers: { ...navigation, 'sec-fetch-mode': 'cors' } },
    ],
    [
      'iframe',
      '/boards',
      { headers: { ...navigation, 'sec-fetch-dest': 'iframe' } },
    ],
    [
      'JSON navigation',
      '/boards',
      { headers: { 'sec-fetch-mode': 'navigate', accept: 'application/json' } },
    ],
    [
      'upgrade',
      '/boards',
      { headers: { ...navigation, upgrade: 'websocket' } },
    ],
    ...(['POST', 'PUT', 'PATCH', 'DELETE'] as const).map(
      (method) =>
        [
          method,
          '/boards',
          { method, headers: navigation, body: 'fixture' },
        ] as const
    ),
  ] as const)(
    'answers a %s with 503 and no redirect',
    async (_case, path, init) => {
      const response = await send(path, init);
      expect(response.status).toBe(503);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('strict-transport-security')).toBe(HSTS);
    }
  );

  it(`leaves ${other} at 302 when only ${app} pins 301`, async () => {
    const response = await handleSubdomainRedirect(
      new Request(`https://${other}.tuturuuu.com/boards`, {
        headers: navigation,
      }),
      unbound('301')
    );
    expect(response.status).toBe(302);
  });

  it('keeps an unlisted unbound host unserved', async () => {
    const response = await handleSubdomainRedirect(
      new Request(`https://${app}.tuturuuu.com/`, { headers: navigation }),
      { SUBDOMAIN_REDIRECT_APPS: 'apps', [key]: '301' }
    );
    expect(response.status).toBe(404);
  });
});

it.each(['307', '301'])(
  'keeps a %s status off unbound hosts outside the consolidation',
  async (status) => {
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/ws', { headers: navigation }),
      { SUBDOMAIN_REDIRECT_APPS: 'tasks', TASKS_LEGACY_REDIRECT_STATUS: status }
    );
    expect(response.status).toBe(302);
  }
);
