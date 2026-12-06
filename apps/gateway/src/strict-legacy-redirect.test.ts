import { describe, expect, it, vi } from 'vitest';
import { handleSubdomainRedirect } from './subdomain-redirect';

const navigate = { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' };
const matrix = [
  ['HTML alone', 'GET', { Accept: 'text/html' }, 200],
  ['navigate alone', 'GET', { 'Sec-Fetch-Mode': 'navigate' }, 200],
  ['both headers', 'GET', navigate, 301],
  [
    'JSON wins',
    'GET',
    { ...navigate, Accept: 'text/html;q=0.4,application/json;q=0.9' },
    200,
  ],
  [
    'HTML wins',
    'GET',
    { ...navigate, Accept: 'application/json;q=0.4,text/html;q=0.9' },
    301,
  ],
  [
    'HTML rejected',
    'GET',
    { ...navigate, Accept: 'text/html;q=0,*/*;q=0.9' },
    200,
  ],
  ['wildcard', 'GET', { ...navigate, Accept: '*/*' }, 200],
  ['no headers', 'GET', {}, 200],
  [
    'RSC',
    'GET',
    { ...navigate, Accept: 'text/x-component,text/html;q=0.2' },
    200,
  ],
  ['HEAD navigation', 'HEAD', navigate, 301],
  ['HEAD HTML alone', 'HEAD', { Accept: 'text/html' }, 200],
  ['POST', 'POST', navigate, 200],
] as const;

describe.each(['learn', 'teach', 'nova', 'admin'])('%s legacy host', (app) => {
  const origin = `https://${app}.tuturuuu.com`;
  const env = { SUBDOMAIN_REDIRECT_APPS: app };
  const binding = `APP_${app.toUpperCase()}`;

  it.each(matrix)('classifies %s', async (_name, method, headers, status) => {
    const fetch = vi.fn(async (_request: Request) => new Response(null));
    const request = new Request(`${origin}/landing`, { method, headers });
    const response = await handleSubdomainRedirect(request, {
      ...env,
      [binding]: { fetch },
    });
    expect(response.status).toBe(status);
    expect(response.headers.get('strict-transport-security')).toBe(
      status === 301 ? 'max-age=63072000' : null
    );
    if (status === 301) expect(fetch).not.toHaveBeenCalled();
    else expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it.each(['/en', '/vi', '/en/deep/?a=1&a=x%2Fy', '/vi/deep/?'])(
    'preserves %s at the first hop',
    async (path) => {
      const request = new Request(origin + path, { headers: navigate });
      const response = await handleSubdomainRedirect(request, {
        ...env,
        [binding]: { fetch: async () => new Response(null) },
      });
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/${app}${path}`
      );
    }
  );

  it('contains a missing service binding without a same-zone fetch', async () => {
    const navigation = await handleSubdomainRedirect(
      new Request(`${origin}/en/deep/?a=1`, { headers: navigate }),
      env
    );
    expect(navigation.status).toBe(302);
    expect(navigation.headers.get('strict-transport-security')).toBe(
      'max-age=63072000'
    );
    expect(navigation.headers.get('location')).toBe(
      `https://tuturuuu.com/${app}/en/deep/?a=1`
    );
    for (const path of [
      '/api/build-info',
      '/vi/verify-token?nextUrl=%2F',
      '/assets/file.js',
    ]) {
      const request = new Request(origin + path, { headers: navigate });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status).toBe(503);
      expect(response.headers.get('strict-transport-security')).toBe(
        'max-age=63072000'
      );
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    const unknown = await handleSubdomainRedirect(
      new Request('https://other.tuturuuu.com/'),
      env
    );
    expect(unknown.status).toBe(404);
  });

  it('preserves machine and callback requests through the service binding', async () => {
    const fetch = vi.fn(async (_request: Request) => new Response(null));
    for (const path of [
      '/api/build-info',
      '/assets/index.js',
      '/vi/verify-token',
      '/auth/callback',
      '/sitemap.xml',
    ]) {
      const request = new Request(`${origin}${path}`, { headers: navigate });
      const response = await handleSubdomainRedirect(request, {
        ...env,
        [binding]: { fetch },
      });
      expect(response.status, path).toBe(200);
      expect(fetch.mock.lastCall?.[0], path).toBe(request);
    }
  });
});

const HSTS = 'max-age=63072000';

describe('legacy redirect HSTS scope', () => {
  it.each(['learn', 'teach', 'nova', 'admin', 'tools'])(
    'leaves the app own HSTS untouched on %s passthrough',
    async (app) => {
      const own = 'max-age=1; includeSubDomains';
      const appResponse = new Response('ok', {
        headers: { 'Strict-Transport-Security': own },
      });
      const request = new Request(`https://${app}.tuturuuu.com/api/health`, {
        headers: navigate,
      });
      const response = await handleSubdomainRedirect(request, {
        SUBDOMAIN_REDIRECT_APPS: app,
        [`APP_${app.toUpperCase()}`]: { fetch: async () => appResponse },
      });
      expect(response).toBe(appResponse);
      expect(response.headers.get('strict-transport-security')).toBe(own);
    }
  );

  it.each([
    ['apps', '/en/personal?x=1', 301, 'https://tuturuuu.com/apps/personal?x=1'],
    ['tools', '/en', 301, 'https://tuturuuu.com/tools'],
    ['tools', '/vi/deep', 301, 'https://tuturuuu.com/tools/vi/deep'],
    ['tasks', '/vi/personal', 307, 'https://tuturuuu.com/tasks/vi/personal'],
  ] as const)(
    'sends HSTS on the %s %s redirect',
    async (app, path, status, location) => {
      const fetch = vi.fn(async (_request: Request) => new Response(null));
      const response = await handleSubdomainRedirect(
        new Request(`https://${app}.tuturuuu.com${path}`, {
          headers: navigate,
        }),
        {
          SUBDOMAIN_REDIRECT_APPS: app,
          [`APP_${app.toUpperCase()}`]: { fetch },
        }
      );
      expect(response.status).toBe(status);
      expect(response.headers.get('location')).toBe(location);
      expect(response.headers.get('strict-transport-security')).toBe(HSTS);
      expect(fetch).not.toHaveBeenCalled();
    }
  );
});
