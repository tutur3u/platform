import { afterEach, expect, it, vi } from 'vitest';
import { ONE_ORIGIN_APP_BASE_PATHS } from '../../../packages/utils/src/app-mounts';
import redirectWorker from './subdomain-redirect-worker';
import gatewayWorker from './worker';

const navigation = { accept: 'text/html', 'sec-fetch-mode': 'navigate' };
// Independent expected-status contract for default (unset) status vars:
// tasks and reviewed strict-cutover canary apps default to 307; every other
// serving host defaults to 301. Kept independent of the worker helper so
// default status drift (e.g. flipping wiki to 307 or research to 301) fails
// this test directly.
const EXPECTED_CANARY_307_APPS = new Set([
  'chat',
  'cms',
  'external',
  'inventory',
  'pay',
  'playground',
  'research',
  'storefront',
  'tasks',
  'track',
  'workspace',
]);
const PARITY_APP_MOUNTS: ReadonlyArray<readonly [string, string]> = [
  ...Object.entries(ONE_ORIGIN_APP_BASE_PATHS),
  ['lms', '/lms'],
  ['research', '/research'],
];
const worldsRedirectPaths: Record<string, string> = {
  hive: '/worlds/labs',
  mind: '/worlds/mind',
};

afterEach(() => vi.unstubAllGlobals());

it('covers every app listed in EXPECTED_CANARY_307_APPS in the parity loop', () => {
  const coveredApps = new Set(PARITY_APP_MOUNTS.map(([app]) => app));
  const uncovered = [...EXPECTED_CANARY_307_APPS].filter(
    (app) => !coveredApps.has(app)
  );
  expect(uncovered).toEqual([]);
});

it.each(PARITY_APP_MOUNTS)(
  'keeps the %s subdomain and its %s mount on the same app binding',
  async (app, basePath) => {
    const fetch = vi.fn(async (_request: Request) => new Response(app));
    const unexpected = vi.fn(async () => new Response('unexpected origin'));
    vi.stubGlobal('fetch', unexpected);
    const ctx = { waitUntil: vi.fn() };
    const binding = { fetch };
    const legacyEnv = {
      SUBDOMAIN_REDIRECT_APPS: app,
      [`APP_${app.replace(/-/gu, '_').toUpperCase()}`]: binding,
    };
    const apexEnv = {
      PUBLIC_HOST: 'tuturuuu.com',
      GATEWAY_MOUNTED_PATHS: basePath,
      [`MOUNT_${basePath.slice(1).toUpperCase()}`]: binding,
      WEB_FAMILY_WEB_REST: { fetch: unexpected },
      ...(app === 'research' ? { RESEARCH_ROUTING_ENABLED: 'true' } : {}),
    };
    const query = '?tag=a%2Fb&tag=c+d';
    const legacy = `https://${app}.tuturuuu.com/${query}`;
    const canonical = `https://tuturuuu.com${basePath}${query}`;

    const navigationRequest = new Request(`${legacy}#local-fragment`, {
      headers: navigation,
    });
    const redirect = await redirectWorker.fetch(navigationRequest, legacyEnv);
    const appOwnsRedirect = app === 'forms' || app === 'git';
    const navigationCalls = Number(appOwnsRedirect);
    if (appOwnsRedirect) {
      expect(redirect.status).toBe(200);
      expect(redirect.headers.get('location')).toBeNull();
      expect(await redirect.text()).toBe(app);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(navigationRequest);
    } else {
      expect(redirect.status).toBe(
        EXPECTED_CANARY_307_APPS.has(app) ? 307 : 301
      );
      expect(redirect.headers.get('location')).toBe(
        `https://tuturuuu.com${worldsRedirectPaths[app] ?? basePath}${query}`
      );
      expect(redirect.headers.get('cache-control')).toBe('no-store');
      expect(await redirect.text()).toBe('');
      expect(fetch).not.toHaveBeenCalled();
    }

    // POST still reaches the legacy service during a navigation cutover.
    const legacyRequest = new Request(legacy, {
      method: 'POST',
      headers: navigation,
      body: 'fixture',
    });
    const legacyResponse = await redirectWorker.fetch(legacyRequest, legacyEnv);
    expect(legacyResponse.status).toBe(200);
    expect(await legacyResponse.text()).toBe(app);
    expect(fetch).toHaveBeenNthCalledWith(navigationCalls + 1, legacyRequest);

    const apexRequest = new Request(canonical, { headers: navigation });
    const apexResponse = await gatewayWorker.fetch(apexRequest, apexEnv, ctx);
    expect(apexResponse.status).toBe(200);
    expect(await apexResponse.text()).toBe(app);
    expect(apexResponse.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(fetch).toHaveBeenCalledTimes(navigationCalls + 2);
    expect(fetch).toHaveBeenNthCalledWith(navigationCalls + 2, apexRequest);
    expect(unexpected).toHaveBeenCalledTimes(0);
    expect(ctx.waitUntil).toHaveBeenCalledTimes(0);
  }
);
