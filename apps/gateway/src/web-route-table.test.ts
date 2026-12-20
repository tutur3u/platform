import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import {
  routeFamily,
  routeOwner,
  START_FAMILY,
  vinextFamilyTarget,
  type WebRouteTable,
  webRouteTable,
} from './web-route-table';
import { type CacheLike, createHandler, type Env } from './worker';

const LOCALES = manifest.locales;
const route = (path: string) => routeFamily(path, LOCALES);

/** A concrete URL for a route pattern (`[x]` → `sample`, catch-alls → `a/b`). */
function sampleUrl(pattern: string, optionalEmpty = false) {
  const parts = pattern
    .split('/')
    .filter(Boolean)
    .flatMap((part) => {
      if (/^\[\[\.\.\./u.test(part)) return optionalEmpty ? [] : ['a', 'b'];
      if (/^\[\.\.\./u.test(part)) return ['a', 'b'];
      if (/^\[/u.test(part)) return ['sample-id'];
      return [part];
    });
  return `/${parts.join('/')}`;
}

describe('vinext route table', () => {
  it('routes Whiteboards entry to Web until the satellite mounts', () => {
    for (const path of ['/whiteboards', '/en/whiteboards', '/vi/whiteboards']) {
      expect(route(path)).toBe('web-rest');
    }
    expect(route('/whiteboards-archive')).toBe('dashboard');
    expect(route('/vi/personal/whiteboards')).toBe('dashboard-apps');
  });

  it('routes every app route entry back to its own family', () => {
    for (const entry of webRouteTable.routes) {
      const urls = [sampleUrl(entry.pattern)];
      if (entry.pattern.includes('[[...')) {
        urls.push(sampleUrl(entry.pattern, true));
      }
      for (const url of urls) {
        expect(route(url), `${entry.pattern} via ${url}`).toBe(entry.family);
        if (entry.localized) {
          const localized = url === '/' ? '/vi' : `/vi${url}`;
          expect(route(localized), `${entry.pattern} via ${localized}`).toBe(
            entry.family
          );
        }
      }
    }
  });

  it('names a binding and an asset prefix for every family, and a catch-all', () => {
    const ids = webRouteTable.families.map((family) => family.id);
    expect(ids).toEqual([
      'api-ops',
      'api-core',
      'public-auth',
      'dashboard-apps',
      'dashboard',
      'web-rest',
    ]);
    expect(webRouteTable.fallback).toBe('web-rest');
    for (const family of webRouteTable.families) {
      expect(family.binding).toBe(
        `WEB_FAMILY_${family.id.toUpperCase().replaceAll('-', '_')}`
      );
      expect(family.assetPrefix).toBe(`/_f/${family.id}`);
      expect(route(`/_f/${family.id}/_next/static/chunks/a.js`)).toBe(
        family.id
      );
    }
  });

  it('serves the OpenNext family deny list from api-ops', () => {
    for (const path of [
      '/api/v1/auth/accounts',
      '/api/v1/auth/accounts/switch',
      '/api/notifications/send-immediate',
      '/api/cron/process-notification-batches',
      '/api/v1/infrastructure/internal-accounts/employees',
      '/api/v1/devboxes/runs',
      '/api/v1/users/chatgpt',
      '/api/ai/chatgpt',
      '/api/ai/chatgpt/new',
    ]) {
      expect(route(path), path).toBe('api-ops');
    }
    // Only localized routes drop a leading locale: these stay locale-prefixed.
    expect(route('/vi/api/ai/chatgpt')).toBe('dashboard');
  });

  it('prefers static segments over workspace segments', () => {
    expect(route('/login')).toBe('public-auth');
    expect(route('/vi/login')).toBe('public-auth');
    expect(route('/')).toBe('public-auth');
    expect(route('/en')).toBe('public-auth');
    expect(route('/cite')).toBe('web-rest');
    expect(route('/integrations')).toBe('web-rest');
    expect(route('/vi/integrations')).toBe('web-rest');
    expect(route('/vi/integrations/settings')).toBe('dashboard');
    expect(route('/personal')).toBe('dashboard');
    expect(route('/vi/personal/settings')).toBe('dashboard');
    expect(route('/personal/tasks')).toBe('dashboard-apps');
    expect(route('/vi/personal/tasks/board/123')).toBe('dashboard-apps');
    expect(route('/api/v1/workspaces')).toBe('api-core');
    expect(route('/api/build-info')).toBe('api-core');
  });

  it.each(['/services', '/outsourcing'])(
    'prefers static %s to a workspace in dashboard',
    (pattern) => {
      expect(webRouteTable.routes).toContainEqual({
        pattern,
        localized: true,
        family: 'dashboard',
      });
      // Give the static match a distinct owner to prove it beats /[wsId].
      const table = {
        ...webRouteTable,
        routes: webRouteTable.routes.map((entry) =>
          entry.pattern === pattern ? { ...entry, family: 'static' } : entry
        ),
      };
      expect(routeFamily('/sample-workspace', LOCALES, table)).toBe(
        'dashboard'
      );
      for (const path of [pattern, `/en${pattern}`, `/vi${pattern}`]) {
        expect(route(path), path).toBe('dashboard');
        expect(routeFamily(path, LOCALES, table), path).toBe('static');
      }
    }
  );

  it('serves the public socials page from web-rest, never a workspace slug', () => {
    for (const path of ['/socials', '/en/socials', '/vi/socials']) {
      expect(route(path), path).toBe('web-rest');
    }
  });

  it('keeps framework and non-canonical paths on the catch-all', () => {
    for (const path of [
      '/_next/image',
      '/_vinext/image',
      '//api/cron',
      '/api\\cron',
    ]) {
      expect(route(path), path).toBe('web-rest');
    }
  });

  it('leaves assets that no vinext family builds with their own route', () => {
    for (const path of [
      '/_next/static/chunks/a.js',
      '/_next/static/css/app.css',
      '/_f/public-docs/_next/static/chunks/a.js',
      '/_f/unknown/x.js',
    ]) {
      expect(route(path), path).toBeNull();
    }
  });

  it('keeps unlisted paths with the family that owns their prefix', () => {
    expect(route('/api/cron/daily')).toBe('api-ops');
    expect(route('/api/v1/devboxes/anything/else')).toBe('api-ops');
    expect(route('/api/v1/unknown')).toBe('api-core');
    expect(route('/vi/legal/unknown')).toBe('public-auth');
    expect(route('/personal/tasks/unknown/deep')).toBe('dashboard-apps');
    // An unknown first segment is a workspace slug, as in the Next.js build.
    expect(route('/no/such/page')).toBe('dashboard');
  });

  it('matches unreserved percent-encodings like their decoded form', () => {
    expect(route('/api/cr%6Fn/daily')).toBe('api-ops');
    expect(route('/%6Cogin')).toBe('public-auth');
  });

  it('serves root /media static files from the homepage family, ahead of workspace routes', () => {
    for (const path of [
      '/media/field-guide/latin.8a5b5841729c.woff2',
      '/media/field-guide/vietnamese.58a2faf88435.woff2',
      '/media/logos/dark.png',
      '/media/google-logo.png',
      '/media/a/b/c/d.webp',
      '/media/x.svg',
      '/media/x.ico',
      '/media/x.gif',
      '/media/x.avif',
      '/media/x.jpg',
      '/media/x.jpeg',
      '/media/x.woff',
      '/MEDIA/Logos/Dark.PNG',
    ]) {
      expect(route(path), path).toBe('public-auth');
    }
    expect(route('/home/new')).toBe('public-auth');
  });

  it('keeps workspace and non-file /media paths on their own routes', () => {
    for (const path of [
      '/media',
      '/media/',
      '/media/settings',
      '/media/logos',
      '/media/x.png/edit',
      '/media/sounds/x.mp3',
      '/media/x.txt',
      '/media/.png',
      '/media-team/x.png',
      '/medias/x.png',
      '/personal/media/x.png',
      '/00000000-0000-4000-8000-000000000000/media/x.png',
      '/en/media/x.png',
      '/vi/media/field-guide/latin.8a5b5841729c.woff2',
    ]) {
      expect(route(path), path).toBe('dashboard');
    }
    // Malformed paths keep the fallback even under /media.
    expect(route('/media//x.png')).toBe('web-rest');
    expect(route('/media\\x.png')).toBe('web-rest');
  });

  it('refuses encoded, dot-segment and trailing-slash /media paths', () => {
    for (const path of [
      '/media/logos/dark.png/',
      '/media/..%2fapi/cron.png',
      '/media/%2e%2e%2flogin.png',
      '/media/a%5cb.png',
      '/media/x%00.png',
      '/media/x%2epng',
      '/media/%6cogos/dark.png',
      '/%6dedia/x.png',
      '/media/../api/cron.png',
      '/media/./x.png',
      '/media/.hidden.png',
    ]) {
      expect(route(path), path).not.toBe('public-auth');
    }
  });

  it('leaves /media to the route table when no homepage family exists', () => {
    const table = {
      ...webRouteTable,
      families: webRouteTable.families.filter(
        (family) => family.id !== 'public-auth'
      ),
    };
    expect(routeFamily('/media/logos/dark.png', LOCALES, table)).toBe(
      'dashboard'
    );
  });
});

class MemoryCache implements CacheLike {
  async match() {
    return undefined;
  }
  async put() {}
}

describe('vinext family dispatch', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(flags: string, extra: Partial<Env> = {}) {
    const web = vi.fn(async (_input: Request) => new Response('web'));
    vi.stubGlobal('fetch', web);
    const calls: { family: string; path: string; search?: string }[] = [];
    const bindings = Object.fromEntries(
      webRouteTable.families.map((family) => [
        family.binding,
        {
          fetch: async (request: Request) => {
            const url = new URL(request.url);
            calls.push({
              family: family.id,
              path: url.pathname,
              ...(url.search ? { search: url.search } : {}),
            });
            return new Response(family.id);
          },
        },
      ])
    );
    const env = {
      PUBLIC_HOST: 'tuturuuu.com',
      GATEWAY_WEB_FAMILIES: flags,
      ...bindings,
      ...extra,
    } as unknown as Env;
    const handle = createHandler({
      cache: () => new MemoryCache(),
      now: () => 0,
      manifest,
    });
    return {
      web,
      calls,
      call: (path: string, init?: RequestInit) =>
        handle(new Request(`https://tuturuuu.com${path}`, init), env),
    };
  }

  const ALL = webRouteTable.families.map((family) => family.id).join(',');

  it('dispatches the field guide to the Web homepage Worker in both locales', async () => {
    const { call } = setup(ALL);
    // /home redirects to /?no-redirect=1 in the Web proxy.
    const homepage = await (await call('/?no-redirect=1')).text();
    expect(homepage).toBe('public-auth');
    for (const prefix of ['', '/en', '/vi']) {
      const response = await call(`${prefix}/home/new`);
      expect(await response.text()).toBe(homepage);
    }
  });

  it('dispatches root /media files to the homepage family uncached, with the query', async () => {
    const { web, calls, call } = setup(ALL);
    const response = await call('/media/logos/dark.png?v=1');
    expect(await response.text()).toBe('public-auth');
    expect(response.headers.get('x-gateway-family')).toBe('public-auth');
    expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
    expect(calls).toEqual([
      { family: 'public-auth', path: '/media/logos/dark.png', search: '?v=1' },
    ]);
    expect(await (await call('/media/settings?f=x.png')).text()).toBe(
      'dashboard'
    );
    expect(web).not.toHaveBeenCalled();
  });

  it('serves root /media files from web-rest when the homepage family is unflagged', async () => {
    const { call } = setup('dashboard');
    expect(await (await call('/media/logos/dark.png')).text()).toBe('web-rest');
  });

  it('serves every path from a family once every family is flagged', async () => {
    const { web, calls, call } = setup(ALL);
    for (const path of [
      '/',
      '/vi/login',
      '/pricing',
      '/personal/tasks',
      '/api/cron/daily',
      '/api/v1/workspaces',
      '/_f/public-auth/_next/static/chunks/a.js',
      '/no/such/page/anywhere',
    ]) {
      const response = await call(path);
      expect(response.headers.get('x-gateway-cache'), path).toBe('FAMILY');
    }
    expect(web).not.toHaveBeenCalled();
    expect(calls.find((entry) => entry.family === 'public-auth')?.path).toBe(
      '/'
    );
    expect(calls.map((entry) => entry.path)).toContain(
      '/_f/public-auth/_next/static/chunks/a.js'
    );
  });

  it('sends unprefixed Next assets to the web-rest fallback', async () => {
    const { web, calls, call } = setup(ALL);
    await call('/_next/static/chunks/app.js');
    await call('/_f/other-builder/a.js');
    expect(calls.map((entry) => entry.family)).toEqual([
      'web-rest',
      'web-rest',
    ]);
    expect(web).not.toHaveBeenCalled();
  });

  it('routes the flagged API families and sends the rest to web-rest', async () => {
    const { web, calls, call } = setup('api-ops,api-core');
    await call('/api/cron/daily', { method: 'POST' });
    await call('/api/v1/workspaces');
    await call('/vi/login');
    expect(calls.map((entry) => entry.family)).toEqual([
      'api-ops',
      'api-core',
      'web-rest',
    ]);
    expect(web).not.toHaveBeenCalled();
  });

  it('preserves verification proofs for a Mira mutation bound to API Core', async () => {
    const core = vi.fn(async (_request: Request) => new Response('api-core'));
    const { call } = setup('api-core', {
      WEB_FAMILY_API_CORE: { fetch: core },
    });
    const path = '/api/v1/workspaces/ws/chat/conversations/chat/messages';
    const headers = {
      authorization: 'Bearer fixture-only',
      'x-tuturuuu-mobile-client': 'fixture-mobile-proof',
      'x-tuturuuu-turnstile-token': 'fixture-turnstile-proof',
      'x-tuturuuu-app-base': '/untrusted',
    };
    const response = await call(path, { method: 'POST', headers });

    expect(response.headers.get('x-gateway-family')).toBe('api-core');
    expect(core).toHaveBeenCalledTimes(1);
    const sent = core.mock.calls[0]?.[0];
    expect(sent?.headers.get('authorization')).toBe(headers.authorization);
    expect(sent?.headers.get('x-tuturuuu-mobile-client')).toBe(
      headers['x-tuturuuu-mobile-client']
    );
    expect(sent?.headers.get('x-tuturuuu-turnstile-token')).toBe(
      headers['x-tuturuuu-turnstile-token']
    );
    expect(sent?.headers.has('x-tuturuuu-app-base')).toBe(false);

    await call(path, { headers });
    const read = core.mock.calls[1]?.[0];
    expect(read?.headers.has('x-tuturuuu-mobile-client')).toBe(false);
    expect(read?.headers.has('x-tuturuuu-turnstile-token')).toBe(false);
  });

  it('serves an unflagged path from web-rest with no family flagged', async () => {
    const { web, calls, call } = setup('');
    const response = await call('/personal/tasks');
    expect(response.headers.get('x-gateway-family')).toBe('web-rest');
    expect(calls).toEqual([{ family: 'web-rest', path: '/personal/tasks' }]);
    expect(web).not.toHaveBeenCalled();
  });

  it('answers 503 when the web-rest binding is missing', async () => {
    const { web, calls, call } = setup('api-ops', {
      WEB_FAMILY_WEB_REST: undefined,
    });
    const response = await call('/personal/tasks');
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('gateway web family unavailable');
    expect(calls).toHaveLength(0);
    expect(web).not.toHaveBeenCalled();
  });

  it('leaves marketing assets on a configured marketing origin', async () => {
    const { web, calls, call } = setup(ALL, {
      MARKETING_ORIGIN: 'https://marketing.example.workers.dev',
    } as Partial<Env>);
    await call('/assets/hero.png');
    expect(calls).toHaveLength(0);
    expect(new URL(web.mock.calls[0]?.[0].url as string).origin).toBe(
      'https://marketing.example.workers.dev'
    );
  });

  it('ignores GATEWAY_MODE=passthrough and a deprecated WEB_ORIGIN', async () => {
    const { web, calls, call } = setup(ALL, {
      GATEWAY_MODE: 'passthrough',
      WEB_ORIGIN: 'https://origin.tuturuuu.com',
    } as Partial<Env>);
    await call('/api/cron/daily');
    await call('/no/such/page');
    expect(calls).toHaveLength(2);
    expect(web).not.toHaveBeenCalled();
  });
});

describe('Start phase routing', () => {
  const START_PREFIXES = ['/ui', '/visualizations'];
  const claimed = (pattern: string) =>
    START_PREFIXES.some(
      (prefix) => pattern === prefix || pattern.startsWith(`${prefix}/`)
    );
  /** The committed table with the ui-docs phase enabled, as the generator emits it. */
  const table: WebRouteTable = {
    ...webRouteTable,
    families: [
      {
        id: START_FAMILY,
        binding: 'WEB_FAMILY_START',
        assetPrefix: '/_f/start',
      },
      ...webRouteTable.families,
    ],
    routes: webRouteTable.routes.map((entry) =>
      claimed(entry.pattern)
        ? {
            ...entry,
            family: START_FAMILY,
            previous: entry.family,
            phase: 'ui-docs',
          }
        : entry
    ),
  };
  const ALL_WITH_START = [
    START_FAMILY,
    ...webRouteTable.families.map((f) => f.id),
  ];

  function env(flags: string[], phases?: string, bound = ALL_WITH_START) {
    const bindings = Object.fromEntries(
      table.families
        .filter((family) => bound.includes(family.id))
        .map((family) => [
          family.binding,
          { fetch: async () => new Response(family.id) },
        ])
    );
    return {
      PUBLIC_HOST: 'tuturuuu.com',
      GATEWAY_WEB_FAMILIES: flags.join(','),
      ...(phases === undefined ? {} : { GATEWAY_WEB_START_PHASES: phases }),
      ...bindings,
    } as unknown as Env;
  }
  const serve = (path: string, e: Env) =>
    vinextFamilyTarget(
      new Request(`https://tuturuuu.com${path}`),
      e,
      LOCALES,
      table
    )?.id ?? null;

  it('claims the phase entries and keeps their previous family', () => {
    expect(
      table.routes.filter((entry) => entry.family === START_FAMILY).length
    ).toBe(7);
    expect(routeOwner('/vi/ui/components/button', LOCALES, table)).toEqual({
      family: START_FAMILY,
      previous: 'public-auth',
      phase: 'ui-docs',
    });
    expect(routeOwner('/visualizations/horse-racing', LOCALES, table)).toEqual({
      family: START_FAMILY,
      previous: 'web-rest',
      phase: 'ui-docs',
    });
  });

  it('serves every path exactly as before while no phase is listed', () => {
    // Every sample path of every route, plus the asset and edge paths, with
    // the family the table without Start gives it. Computed once: the walk
    // below repeats it for each environment.
    const paths: string[] = [];
    for (const entry of webRouteTable.routes) {
      const urls = [sampleUrl(entry.pattern)];
      if (entry.pattern.includes('[[...'))
        urls.push(sampleUrl(entry.pattern, true));
      for (const url of urls) {
        paths.push(url);
        if (entry.localized) paths.push(url === '/' ? '/vi' : `/vi${url}`);
      }
    }
    paths.push(
      ...webRouteTable.families.map(
        (family) => `/_f/${family.id}/_next/static/chunks/a.js`
      ),
      '/_f/public-docs/_next/static/chunks/a.js',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/_vinext/x',
      '/media/logo.png',
      '/media',
      '/ui//setup',
      '/ui%2Fsetup',
      '/UI/Setup',
      '/vi',
      '/'
    );
    const before = paths.map((path) => ({
      path,
      family: routeFamily(path, LOCALES),
    }));
    expect(before.length).toBeGreaterThan(webRouteTable.routes.length);

    for (const [phases, e] of [
      ['unset', env(ALL_WITH_START)],
      ['empty', env(ALL_WITH_START, '')],
      ['other-phase', env(ALL_WITH_START, 'other-phase')],
    ] as const) {
      const changed = before.flatMap(({ path, family }) => {
        const served = serve(path, e);
        return served === family ? [] : [{ path, before: family, served }];
      });
      expect(changed, `phases ${phases}`).toEqual([]);
    }
  });

  it('serves Start assets once Start is flagged and bound, with no phase listed', () => {
    // The one deliberate difference from the table without Start: its assets
    // need no phase id, only the family flag and binding.
    expect(routeFamily('/_f/start/assets/app.js', LOCALES)).toBeNull();
    expect(serve('/_f/start/assets/app.js', env(ALL_WITH_START))).toBe(
      START_FAMILY
    );
  });

  it('serves the claimed paths from Start once the phase is listed, flagged and bound', () => {
    const e = env(ALL_WITH_START, ' ui-docs ');
    for (const path of [
      '/ui',
      '/en/ui',
      '/vi/ui/components',
      '/ui/components/button',
      '/ui/anything/else',
      '/visualizations/horse-racing',
      '/vi/visualizations/horse-racing',
      '/_f/start/assets/app.js',
    ]) {
      expect(serve(path, e), path).toBe(START_FAMILY);
    }
    // Unclaimed paths, including unmatched ones under a claimed prefix, keep their owner.
    for (const path of [
      '/about',
      '/login',
      '/visualizations',
      '/visualizations/other',
      '/uikit',
      '/api/health',
    ]) {
      expect(serve(path, e), path).toBe(routeFamily(path, LOCALES));
    }
  });

  it('falls back to the previous family when Start is unflagged or unbound', () => {
    const others = webRouteTable.families.map((family) => family.id);
    for (const e of [
      env(others, 'ui-docs'),
      env(ALL_WITH_START, 'ui-docs', others),
    ]) {
      expect(serve('/ui/setup', e)).toBe('public-auth');
      expect(serve('/visualizations/horse-racing', e)).toBe('web-rest');
      // Start assets have no previous family: the gateway's fallback serves them.
      expect(serve('/_f/start/assets/app.js', e)).toBeNull();
    }
  });

  it('defers to the previous family flag when Start does not serve', () => {
    const e = env([START_FAMILY, 'web-rest']);
    expect(serve('/ui/setup', e)).toBeNull();
    expect(serve('/visualizations/horse-racing', e)).toBe('web-rest');
  });
});
