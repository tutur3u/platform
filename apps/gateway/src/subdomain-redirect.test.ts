import { describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { handleSubdomainRedirect } from './subdomain-redirect';
import {
  tasksAcceptCases,
  tasksDocumentHeaders,
} from './tasks-accept.test-fixtures';
import { createHandler } from './worker';

function setup(apps = 'tasks', app = 'tasks') {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(`app ${new URL(request.url).href}`, { status: 200 })
  );
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: apps,
      [`APP_${app.toUpperCase()}`]: { fetch },
    },
  };
}

const navigation = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html',
};

describe('handleSubdomainRedirect', () => {
  it.each([
    ['infra', '/admin', 301],
    ['admin', '/admin', 301],
    ['infrastructure', '/admin', 301],
    ['store', '/storefront', 307],
    ['stores', '/storefront', 307],
    ['storefronts', '/storefront', 307],
    ['storefront', '/storefront', 307],
  ] as const)(
    'routes legacy %s navigation to its canonical mount',
    async (app, base, expectedStatus) => {
      const { env, fetch } = setup(app, app);
      const response = await handleSubdomainRedirect(
        new Request(`https://${app}.tuturuuu.com/vi/personal?ref=a%2Fb&ref=x`, {
          headers: navigation,
        }),
        env
      );

      expect(response.status).toBe(expectedStatus);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com${base}/vi/personal?ref=a%2Fb&ref=x`
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('canonicalizes navigation only within the configured shared host', async () => {
    const { env, fetch } = setup('infra', 'infra');
    const settings = { ...env, SHARED_HOST: 'preview.example' };
    const admitted = await handleSubdomainRedirect(
      new Request('https://infra.preview.example/vi/settings?tab=access', {
        headers: navigation,
      }),
      settings
    );

    expect(admitted.status).toBe(301);
    expect(admitted.headers.get('location')).toBe(
      'https://preview.example/admin/vi/settings?tab=access'
    );

    const outside = await handleSubdomainRedirect(
      new Request('https://infra.tuturuuu.com/vi/settings', {
        headers: navigation,
      }),
      settings
    );
    expect(outside.status).toBe(404);
    expect(outside.headers.has('location')).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('301s a Finance deep link with its query and leaves its callback in place', async () => {
    const { fetch } = setup();
    const env = {
      SUBDOMAIN_REDIRECT_APPS: 'apps,finance',
      APP_FINANCE: { fetch },
    };
    const response = await handleSubdomainRedirect(
      new Request(
        'https://finance.tuturuuu.com/vi/personal/wallets?ref=a&ref=b',
        {
          headers: { accept: 'text/html' },
        }
      ),
      env
    );
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/finance/vi/personal/wallets?ref=a&ref=b'
    );
    expect(fetch).not.toHaveBeenCalled();

    const callback =
      'https://finance.tuturuuu.com/verify-token?nextUrl=%2Fpersonal';
    await handleSubdomainRedirect(
      new Request(callback, { headers: navigation }),
      env
    );
    expect(fetch.mock.calls[0]?.[0].url).toBe(callback);
  });

  it('301s a Whiteboards board link and keeps its callback and API on the subdomain', async () => {
    const { fetch } = setup();
    const env = {
      SUBDOMAIN_REDIRECT_APPS: 'apps,whiteboards',
      APP_WHITEBOARDS: { fetch },
    };
    const response = await handleSubdomainRedirect(
      new Request(
        'https://whiteboards.tuturuuu.com/vi/personal/11111111-1111-4111-8111-111111111111?ref=a',
        { headers: navigation }
      ),
      env
    );
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/whiteboards/vi/personal/11111111-1111-4111-8111-111111111111?ref=a'
    );
    expect(fetch).not.toHaveBeenCalled();

    for (const passthrough of [
      'https://whiteboards.tuturuuu.com/verify-token?nextUrl=%2Fpersonal',
      'https://whiteboards.tuturuuu.com/api/build-info',
    ]) {
      await handleSubdomainRedirect(
        new Request(passthrough, { headers: navigation }),
        env
      );
      expect(fetch.mock.calls.at(-1)?.[0].url).toBe(passthrough);
    }
  });

  it('301s a Drive folder link and keeps its storage API and callback on the subdomain', async () => {
    const { fetch } = setup();
    const env = { SUBDOMAIN_REDIRECT_APPS: 'apps,drive', APP_DRIVE: { fetch } };
    const response = await handleSubdomainRedirect(
      new Request(
        'https://drive.tuturuuu.com/en/personal?path=Marketing%2FBrand&path=x',
        { headers: navigation }
      ),
      env
    );
    expect(response.status).toBe(301);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/drive/personal?path=Marketing%2FBrand&path=x'
    );
    expect(fetch).not.toHaveBeenCalled();

    for (const passthrough of [
      'https://drive.tuturuuu.com/verify-token?nextUrl=%2Fpersonal',
      'https://drive.tuturuuu.com/api/v1/workspaces/personal/storage/list',
    ]) {
      await handleSubdomainRedirect(
        new Request(passthrough, { headers: navigation }),
        env
      );
      expect(fetch.mock.calls.at(-1)?.[0].url).toBe(passthrough);
    }
  });

  it('307s a Tasks navigation to its mount with path and query', async () => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/en/ws/boards/b1?x=1&y=2', {
        headers: navigation,
      }),
      env
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/en/ws/boards/b1?x=1&y=2'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('switches only Tasks to a permanent redirect when explicitly configured', async () => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/vi/personal?x=1&x=2', {
        headers: navigation,
      }),
      { ...env, TASKS_LEGACY_REDIRECT_STATUS: '301' }
    );

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/vi/personal?x=1&x=2'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['apps', 'calendar', 'mail', 'meet', 'tasks'])(
    'maps the %s subdomain root to the bare mount',
    async (app) => {
      const { env, fetch } = setup(app, app);
      const response = await handleSubdomainRedirect(
        new Request(`https://${app}.tuturuuu.com/?q=1`, {
          headers: { accept: 'text/html' },
        }),
        env
      );
      expect(response.status).toBe(app === 'tasks' ? 307 : 301);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/${app}?q=1`
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('uses the bare English path for a non-Tasks mount', async () => {
    const { env } = setup('mail', 'mail');
    const response = await handleSubdomainRedirect(
      new Request('https://mail.tuturuuu.com/en/personal/?tab=a&tab=b', {
        headers: navigation,
      }),
      env
    );

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/mail/personal?tab=a&tab=b'
    );
  });

  it.each(['/en/', '/en', '/enigma', '/vi/', '/vi/ws/r%C3%A9sum%C3%A9/%2f/'])(
    'preserves the Tasks path %s and raw query in HEAD',
    async (path) => {
      const { env, fetch } = setup();
      const query = '?x=%2f&x=a+b&x=a%20b&flag&empty=';
      const response = await handleSubdomainRedirect(
        new Request(`https://tasks.tuturuuu.com${path}${query}`, {
          method: 'HEAD',
          headers: navigation,
        }),
        env
      );
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/tasks${path}${query}`
      );
      expect(response.headers.get('vary')).toBe(
        'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest, Upgrade'
      );
      expect(response.body).toBeNull();
      expect(await response.text()).toBe('');
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['//fixture.invalid/', '/fixture.invalid/'],
    ['//vi/workspace//boards/b1', '/vi/workspace//boards/b1'],
    ['///', ''],
    ['/\\fixture.invalid/', '/fixture.invalid/'],
    ['/%2F%5Cfixture.invalid/', '/%2F%5Cfixture.invalid/'],
    ['//label@fixture.invalid/', '/label@fixture.invalid/'],
    ['/board%0D%0Afixture%3Avalue', '/board%0D%0Afixture%3Avalue'],
  ])(
    'keeps a Tasks redirect for %s on the apex mount',
    async (path, suffix) => {
      const { env, fetch } = setup();
      const response = await handleSubdomainRedirect(
        new Request(`https://tasks.tuturuuu.com${path}`, {
          headers: navigation,
        }),
        env
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/tasks${suffix}`
      );
      expect(response.headers.has('fixture')).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('redirects a Tasks navigation with a session without setting a cookie', async () => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/en/workspace', {
        headers: { ...navigation, Cookie: 'session=fixture' },
      }),
      env
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/en/workspace'
    );
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['/api', '/auth', '/verify-token'])(
    'forwards Tasks credentials on %s',
    async (path) => {
      const { env, fetch } = setup();
      const request = new Request(`https://tasks.tuturuuu.com${path}`, {
        headers: {
          ...navigation,
          Cookie: 'session=fixture',
          Authorization: 'Bearer fixture',
        },
      });

      expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      const forwarded = fetch.mock.calls[0]?.[0];
      expect(forwarded?.headers.get('cookie')).toBe('session=fixture');
      expect(forwarded?.headers.get('authorization')).toBe('Bearer fixture');
    }
  );

  it.each([
    [
      '/api/v1/webhooks/fixture',
      { method: 'POST', body: '{"event":"fixture"}' },
    ],
    ['/api/v1/workspaces/w/tasks', { headers: { accept: 'application/json' } }],
  ] as const)(
    'passes the integration request for %s through',
    async (path, init) => {
      const { env, fetch } = setup();
      const request = new Request(`https://tasks.tuturuuu.com${path}`, init);
      const response = await handleSubdomainRedirect(request, env);

      expect(response.status).toBe(200);
      expect(response.headers.has('location')).toBe(false);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    }
  );

  it('forwards a Tasks write to a document path unchanged', async () => {
    const { env, fetch } = setup();
    const request = new Request('https://tasks.tuturuuu.com/vi/personal', {
      method: 'POST',
      headers: navigation,
      body: 'fixture',
    });

    expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it.each(['/?tab=board', '/vi/personal?tab=board'])(
    'routes the Tasks destination for %s to the apex binding without a loop',
    async (suffix) => {
      const { env, fetch } = setup();
      const redirect = await handleSubdomainRedirect(
        new Request(`https://tasks.tuturuuu.com${suffix}`, {
          headers: navigation,
        }),
        env
      );
      expect(redirect.status).toBe(307);
      const destination = new Request(redirect.headers.get('location') ?? '', {
        headers: navigation,
      });
      const legacy = await handleSubdomainRedirect(destination, env);
      expect(legacy.status).toBe(404);
      expect(legacy.headers.get('location')).toBeNull();

      const apex = createHandler({
        cache: () => {
          throw new Error('mounted Tasks must bypass the gateway cache');
        },
        now: () => 0,
        manifest,
      });
      const mounted = await apex(destination, {
        PUBLIC_HOST: 'tuturuuu.com',
        GATEWAY_MOUNTED_PATHS: '/tasks,/tasks/*',
        MOUNT_TASKS: { fetch },
      });
      expect(mounted.status).toBe(200);
      expect(mounted.headers.get('location')).toBeNull();
      expect(mounted.headers.get('x-gateway-cache')).toBe('MOUNT');
      expect(fetch).toHaveBeenCalledExactlyOnceWith(destination);
    }
  );

  it.each([
    'https://tasks.tuturuuu.com/api/v1/workspaces/w/tasks',
    'https://tasks.tuturuuu.com/_serverFn/abc',
    'https://tasks.tuturuuu.com/assets/index-abcdef12.js',
    'https://tasks.tuturuuu.com/favicon.ico',
    'https://tasks.tuturuuu.com/offline.css?ref=old',
    'https://tasks.tuturuuu.com/offline.js',
    'https://tasks.tuturuuu.com///favicon-32x32.png',
    'https://tasks.tuturuuu.com/vi/webhooks/fixture',
    'https://tasks.tuturuuu.com/verify-token?token=t&nextUrl=%2F',
    'https://tasks.tuturuuu.com//verify-token?token=t&nextUrl=%2F',
    'https://tasks.tuturuuu.com///vi/verify-token?token=t',
    'https://tasks.tuturuuu.com/en//verify-token',
    'https://tasks.tuturuuu.com//en///verify-token?x',
    'https://tasks.tuturuuu.com/en/verify-token?token=t',
    'https://tasks.tuturuuu.com/vi/verify-token?token=t',
    'https://tasks.tuturuuu.com/vi/api/v1/workspaces/w/tasks',
    'https://tasks.tuturuuu.com/serwist/sw.js',
    'https://tasks.tuturuuu.com/offline.html',
    'https://tasks.tuturuuu.com/.well-known/apple-app-site-association',
  ])('passes machine path %s through to the app', async (href) => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request(href, { headers: navigation }),
      env
    );
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[0].url).toBe(href);
  });

  it.each([
    ['calendar', '/api/v1/calendar/auth/callback?code=fixture'],
    ['calendar', '/_calendar/functions/fixture'],
    ['calendar', '/_fn/fixture'],
    ['mail', '/api/v1/webhooks/mail/cloudflare'],
    ['mail', '/_mail/fixture'],
    ['mail', '/_rum'],
    ['meet', '/realtime'],
    ['meet', '/live-connect'],
    ['meet', '/_meet'],
    ['meet', '/vi/native-collaboration'],
  ])('passes the %s integration path %s through', async (app, path) => {
    const { env, fetch } = setup(app, app);
    const request = new Request(`https://${app}.tuturuuu.com${path}`, {
      headers: navigation,
    });
    expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it('passes non-navigation requests through', async () => {
    const { env, fetch } = setup();
    const request = new Request('https://tasks.tuturuuu.com/en/ws', {
      headers: { 'sec-fetch-mode': 'cors' },
    });
    expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it.each([
    { ...navigation, accept: 'application/json', 'sec-fetch-dest': 'document' },
    {
      ...navigation,
      accept: 'text/html;q=0.4, application/json;q=0.9',
      'sec-fetch-dest': 'document',
    },
    { accept: 'text/html;q=0' },
    { accept: 'text/html;profile="a,b";q=0' },
  ])(
    'keeps a non-HTML Tasks request on the legacy Worker (%j)',
    async (headers) => {
      const { env, fetch } = setup();
      const request = new Request(
        'https://tasks.tuturuuu.com/en/personal/boards?x=%2f',
        {
          headers: new Headers(Object.entries(headers)),
        }
      );
      const response = await handleSubdomainRedirect(request, env);

      expect(response.status).toBe(200);
      expect(response.headers.has('location')).toBe(false);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    }
  );

  it.each(tasksAcceptCases)(
    'legacy Tasks negotiates $name',
    async ({ accept, redirect }) => {
      const { env, fetch } = setup();
      const path = '/en/personal/boards?x=%2f&x=a+b';
      const request = new Request(`https://tasks.tuturuuu.com${path}`, {
        headers: tasksDocumentHeaders(accept),
      });
      const response = await handleSubdomainRedirect(request, env);

      expect(response.status).toBe(redirect ? 307 : 200);
      expect(response.headers.get('location')).toBe(
        redirect ? `https://tuturuuu.com/tasks${path}` : null
      );
      if (redirect) expect(fetch).not.toHaveBeenCalled();
      else expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    }
  );

  it('redirects a Tasks request when it prefers HTML over JSON', async () => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/en/personal/boards?x=%2f', {
        headers: {
          ...navigation,
          accept: 'application/json;q=0.2, text/html;q=0.9, */*;q=0.8',
          'sec-fetch-dest': 'document',
        },
      }),
      env
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/en/personal/boards?x=%2f'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'passes %s through',
    async (method) => {
      const { env, fetch } = setup();
      const mutation = new Request('https://tasks.tuturuuu.com/en/ws', {
        method,
        headers: navigation,
        body: 'x',
      });
      expect((await handleSubdomainRedirect(mutation, env)).status).toBe(200);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(mutation);
      expect(await mutation.text()).toBe('x');
    }
  );

  it.each([
    ['tasks', 'apps'],
    ['finance', 'apps,calendar,mail,meet,tasks'],
    ['mastermind', 'apps,mastermind'],
  ])('leaves the %s subdomain in service', async (app, apps) => {
    const { env, fetch } = setup(apps, app);
    const request = new Request(`https://${app}.tuturuuu.com/en/ws`, {
      headers: navigation,
    });
    expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it.each([
    'https://evil.example/tasks',
    'https://tuturuuu.com/tasks',
    'https://a.tasks.tuturuuu.com/',
    'https://finance.tuturuuu.com/',
    'https://tasks.tuturuuu.com.evil.example/',
    'https://api.tuturuuu.com/',
  ])('refuses %s, which has no app binding', async (href) => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request(href, { headers: navigation }),
      env
    );
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Worlds consolidation redirects', () => {
  it.each([
    ['mind', '/', '/worlds/mind'],
    [
      'mind',
      '/personal/boards/b1?ref=a',
      '/worlds/mind/personal/boards/b1?ref=a',
    ],
    ['mind', '/en/personal', '/worlds/mind/personal'],
    ['hive', '/', '/worlds/labs'],
    [
      'hive',
      '/request-access?from=nav',
      '/worlds/labs/request-access?from=nav',
    ],
    [
      'hive',
      '/vi/request-access?ref=a%2Fb&ref=c',
      '/worlds/labs/vi/request-access?ref=a%2Fb&ref=c',
    ],
  ])('redirects %s navigation at %s to %s', async (app, path, target) => {
    const { env, fetch } = setup('apps,mind,hive', app);
    const response = await handleSubdomainRedirect(
      new Request(`https://${app}.tuturuuu.com${path}`, {
        headers: navigation,
      }),
      env
    );
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      `https://tuturuuu.com${target}`
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });

  describe.each(['mind', 'hive'])('%s legacy service', (app) => {
    it.each(
      ['', '/en', '/vi'].flatMap((locale) =>
        [
          '/api/build-info',
          '/_serverFn/abc',
          '/verify-token?token=fixture',
          '/auth/callback',
          '/assets/app.js',
          '/robots.txt',
        ].map((path) => locale + path)
      )
    )('passes machine path %s through unchanged', async (path) => {
      const { env, fetch } = setup('apps,mind,hive', app);
      const request = new Request(`https://${app}.tuturuuu.com${path}`, {
        headers: navigation,
      });
      expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      expect(fetch.mock.calls[0]?.[0]).toBe(request);
    });

    it.each([
      [
        'fetch',
        'apps,mind,hive',
        '/personal',
        { headers: { ...navigation, 'sec-fetch-mode': 'cors' } },
      ],
      [
        'mutation',
        'apps,mind,hive',
        '/personal',
        { method: 'POST', headers: navigation, body: 'fixture' },
      ],
      [
        'unlisted navigation',
        'apps',
        '/en/personal?ref=a',
        { headers: navigation },
      ],
    ] as const)(
      'passes %s through unchanged',
      async (_case, apps, path, init) => {
        const { env, fetch } = setup(apps, app);
        const request = new Request(`https://${app}.tuturuuu.com${path}`, init);
        expect((await handleSubdomainRedirect(request, env)).status).toBe(200);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        expect(fetch.mock.calls[0]?.[0]).toBe(request);
      }
    );
  });

  it('keeps published Worlds hosts outside the legacy redirect worker', async () => {
    const { fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request('https://demo.worlds.tuturuuu.com/', { headers: navigation }),
      {
        SUBDOMAIN_REDIRECT_APPS: 'apps,mind,hive,worlds,demo.worlds',
        APP_MIND: { fetch },
        APP_HIVE: { fetch },
        APP_WORLDS: { fetch },
        'APP_DEMO.WORLDS': { fetch },
      }
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
