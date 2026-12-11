import { afterEach, describe, expect, it, vi } from 'vitest';
import { withApiPathAdmission } from './api-path-admission';
import { manifest } from './manifest';
import redirectWorker from './subdomain-redirect-worker';
import { webRouteTable } from './web-route-table';
import gatewayWorker from './worker';

const PUBLIC_ORIGIN = 'https://tuturuuu.com';
const CONFIG_ID_PATH = '/api/v1/users/me/workspaces';

function apex() {
  const fetch = vi.fn(async () => new Response('unexpected upstream'));
  const cache = { match: vi.fn(), put: vi.fn() };
  const ctx = { waitUntil: vi.fn() };
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('caches', { default: cache });
  const families = [
    ...webRouteTable.families,
    ...(manifest.webFamilies?.families ?? []),
  ];
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    GATEWAY_MOUNTED_PATHS: '/tasks,/tasks/*,/ai,/ai/*,/wiki,/wiki/*',
    MOUNT_TASKS: { fetch },
    MOUNT_AI: { fetch },
    MOUNT_WIKI: { fetch },
    PUBLIC_WIKI_RATE_LIMIT: { limit: async () => ({ success: true }) },
    GATEWAY_MARKETING_GROUPS: 'company',
    MARKETING_ORIGIN: 'https://marketing.example',
    GATEWAY_WEB_FAMILIES: families.map(({ id }) => id).join(','),
    ...Object.fromEntries(families.map(({ binding }) => [binding, { fetch }])),
  };
  return {
    request: (request: Request) => {
      request.headers.set('CF-Connecting-IP', '192.0.2.10');
      return gatewayWorker.fetch(request, env, ctx);
    },
    expectNoUpstreamWork() {
      expect(fetch).toHaveBeenCalledTimes(0);
      expect(cache.match).toHaveBeenCalledTimes(0);
      expect(cache.put).toHaveBeenCalledTimes(0);
      expect(ctx.waitUntil).toHaveBeenCalledTimes(0);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

const apiCases = [
  [
    'encoded slash in a workspace ID',
    `${CONFIG_ID_PATH}/a%2fb/configs/demo`,
    400,
  ],
  [
    'encoded traversal in a workspace ID',
    '/api/v1/workspaces/%2e%2e%2fother/tasks',
    400,
  ],
  [
    'double-encoded traversal in a workspace ID',
    `${CONFIG_ID_PATH}/%252e%252e/configs/demo`,
    400,
  ],
  ['encoded backslash', `${CONFIG_ID_PATH}/a%5Cb/configs/demo`, 400],
  ['double-encoded slash', `${CONFIG_ID_PATH}/a%252Fb/configs/demo`, 400],
  ['double-encoded backslash', `${CONFIG_ID_PATH}/a%255cb/configs/demo`, 400],
  ['NUL within an ID', `${CONFIG_ID_PATH}/a%00b/configs/demo`, 400],
  ['NUL in non-workspace segment', '/api/v1/storage/file%00.png', 400],
  ['leading duplicate slash', '//api/v1/workspaces/personal', 400],
  ['duplicate slash after version', '/api/v1//workspaces/personal', 400],
  ['empty middle segment', `${CONFIG_ID_PATH}//configs/demo`, 400],
  ['trailing duplicate slash', '/api/v1/workspaces/personal/tasks//', 400],
  ['trailing dot in an ID', `${CONFIG_ID_PATH}/personal./configs/demo`, 400],
  [
    'encoded query delimiter',
    `${CONFIG_ID_PATH}/personal%3Fq/configs/demo`,
    400,
  ],
  [
    'encoded fragment delimiter',
    `${CONFIG_ID_PATH}/personal%23q/configs/demo`,
    400,
  ],
  ['oversize ASCII segment', `/api/v1/workspaces/${'a'.repeat(2049)}`, 400],
  [
    'oversize UTF-8 segment',
    `/api/v1/storage/${'%F0%9F%90%88'.repeat(2050)}`,
    400,
  ],
  ['encoded slash in API family', '/api/v1/workspaces%2fpersonal', 404],
  ['encoded backslash in API family', '/api/v1/workspaces%5cpersonal', 404],
  [
    'double-encoded traversal in API family',
    '/api/v1/%252e%252e/workspaces',
    404,
  ],
  ['unknown app API prefix', '/api/v1/unknown-app/items', 404],
  [
    'query resembling a route',
    '/api/v1/unknown-test-family?next=/api/v1/users',
    404,
  ],
  [
    'fragment resembling a route',
    '/api/v1/unknown-test-family#/api/v1/users',
    404,
  ],
] satisfies ReadonlyArray<readonly [string, string, 400 | 404]>;

describe('API ingress rejects malformed workspace paths before dispatch', () => {
  it.each(apiCases)('%s', async (_label, path, status) => {
    const edge = apex();
    const upstream = vi.fn(async () => new Response('unexpected downstream'));
    const direct = withApiPathAdmission({ fetch: upstream });

    for (const method of ['GET', 'HEAD', 'POST']) {
      const request = new Request(`${PUBLIC_ORIGIN}${path}`, { method });
      for (const response of [
        await edge.request(request),
        await direct.fetch(request, undefined, undefined),
      ]) {
        expect(response.status, method).toBe(status);
        expect([...response.headers]).toEqual([
          ['cache-control', 'no-store'],
          ['content-type', 'application/json'],
        ]);
        const message =
          status === 400 ? 'Invalid API path' : 'API family not found';
        expect(await response.text()).toBe(
          method === 'HEAD' ? '' : JSON.stringify({ error: message })
        );
      }
    }
    edge.expectNoUpstreamWork();
    expect(upstream).toHaveBeenCalledTimes(0);
  });
});

describe('apex service worker requests with non-allowlisted paths', () => {
  it.each([
    [
      'literal traversal',
      '/fixture/../tasks/serwist/other.js',
      '/tasks/serwist/other.js',
    ],
    [
      'encoded traversal',
      '/fixture/%2e%2E/tasks/serwist/other.js',
      '/tasks/serwist/other.js',
    ],
    [
      'mixed traversal',
      '/fixture/.%2E/tasks/serwist/other.js',
      '/tasks/serwist/other.js',
    ],
    [
      'literal backslash',
      '/tasks\\serwist\\other.js',
      '/tasks/serwist/other.js',
    ],
    ['encoded slash', '/tasks/serwist%2Fsw.js', '/tasks/serwist%2Fsw.js'],
    ['encoded backslash', '/tasks/serwist%5csw.js', '/tasks/serwist%5csw.js'],
    [
      'double-encoded slash',
      '/tasks/serwist%252fsw.js',
      '/tasks/serwist%252fsw.js',
    ],
    [
      'double-encoded backslash',
      '/tasks/serwist%255Csw.js',
      '/tasks/serwist%255Csw.js',
    ],
    ['trailing dot', '/about.', '/about.'],
    ['NUL', '/tasks/serwist/sw.js%00', '/tasks/serwist/sw.js%00'],
    [
      'query and fragment',
      '/about?next=/serwist/sw.js#/tasks/serwist/sw.js',
      '/about',
    ],
  ])('refuses %s at the public entry', async (_label, path, normalized) => {
    const edge = apex();
    const request = new Request(`${PUBLIC_ORIGIN}${path}`, {
      headers: { 'Service-Worker': 'script' },
    });
    // Requests expose the normalized URL, not the original request target.
    expect(new URL(request.url).pathname).toBe(normalized);
    const response = await edge.request(request);
    expect(response.status).toBe(403);
    expect([...response.headers]).toEqual([['cache-control', 'no-store']]);
    expect(await response.text()).toBe('');
    edge.expectNoUpstreamWork();
  });
});

describe('legacy Worker host admission', () => {
  it.each([
    ['unknown app', 'unknown-test-app.tuturuuu.com', 'GET'],
    ['homoglyph app label', 'tаsks.tuturuuu.com', 'GET'],
    ['homoglyph shared domain', 'tasks.tuturuuս.com', 'GET'],
    ['trailing root dot', 'tasks.tuturuuu.com.', 'GET'],
    ['empty host label', 'tasks..tuturuuu.com', 'GET'],
    ['unbound method target', 'unknown-test-app.tuturuuu.com', 'POST'],
  ])('refuses %s without forwarding', async (_label, host, method) => {
    const fetch = vi.fn(async () => new Response('unexpected upstream'));
    vi.stubGlobal('fetch', fetch);
    const response = await redirectWorker.fetch(
      new Request(`https://${host}/fixtures?next=https://tasks.tuturuuu.com`, {
        method,
        headers: {
          accept: 'text/html',
          'x-forwarded-host': 'tasks.tuturuuu.com',
        },
      }),
      { APP_TASKS: { fetch }, SUBDOMAIN_REDIRECT_APPS: 'tasks' }
    );
    expect(response.status).toBe(404);
    expect([...response.headers]).toEqual([
      ['cache-control', 'no-store'],
      ['content-type', 'text/plain'],
    ]);
    expect(await response.text()).toBe('Not Found');
    expect(fetch).toHaveBeenCalledTimes(0);
  });
});

describe('gateway mount, origin and method rejection matrix', () => {
  it.each([
    ['encoded traversal on mounted carve-out', '/ai/tmp/%2e%2e/chats', true],
    [
      'double-encoded traversal on mounted carve-out',
      '/ai/tmp/%252e%252e/chats',
      false,
    ],
    ['encoded slash on mounted carve-out', '/ai/chats%2fref', false],
    ['double-encoded slash on mounted carve-out', '/ai/chats%252fref', false],
    ['encoded backslash on mounted carve-out', '/wiki/p%5cref', false],
    ['double-encoded backslash on mounted carve-out', '/wiki/p%255cref', false],
    ['raw backslash on mounted carve-out', '/ai/chats\\ref', true],
    ['NUL byte on mounted carve-out', '/ai/chats/%00', false],
    ['duplicate slash on mounted carve-out', '/wiki//s/doc', false],
  ])(
    'rejects %s with 400 before forwarding',
    async (_label, path, preserveRawUrl) => {
      const edge = apex();
      const url = `${PUBLIC_ORIGIN}${path}`;
      const request = new Request(url);
      if (preserveRawUrl) Object.defineProperty(request, 'url', { value: url });
      const response = await edge.request(request);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('invalid gateway mount path');
      edge.expectNoUpstreamWork();
    }
  );

  it.each([
    ['NUL byte on marketing asset path', '/assets/fixture.js%00', false],
    ['NUL byte on marketing page query', '/about?q=%00', false],
    ['raw backslash on marketing asset', '/assets/sub\\fixture.js', true],
    ['encoded CRLF on marketing asset', '/assets/fixture%0d%0a.js', false],
  ])(
    'rejects %s with 400 before cache or origin fetch',
    async (_label, path, preserveRawUrl) => {
      const edge = apex();
      const url = `${PUBLIC_ORIGIN}${path}`;
      const request = new Request(url);
      if (preserveRawUrl) Object.defineProperty(request, 'url', { value: url });
      const response = await edge.request(request);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('invalid gateway forwarding URL');
      edge.expectNoUpstreamWork();
    }
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'rejects %s on marketing assets with 405 before cache or origin work',
    async (method) => {
      const edge = apex();
      const response = await edge.request(
        new Request(`${PUBLIC_ORIGIN}/assets/fixture.js`, { method })
      );
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('GET, HEAD');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
      edge.expectNoUpstreamWork();
    }
  );
});
