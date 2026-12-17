import { createMemoryHistory, isNotFound } from '@tanstack/react-router';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRouter } from '../router';
import { Route as SplatRoute } from '../routes/$';
import { AppsGatewayPage } from './gateway-page';

// The root loader is a server function; the routing under test only needs its data.
vi.mock('./page-data', () => ({
  loadGateway: async () => ({ locale: 'en' }),
}));

const globals = globalThis as { [APP_BASE_GLOBAL]?: string };

afterEach(() => {
  delete globals[APP_BASE_GLOBAL];
});

/**
 * Builds the router the way the browser does: `getRouter()` under the
 * document's runtime base, then Start hydration resetting `basepath` to the
 * build-time root before the first load.
 */
async function hydratedRouter(appBase: string, path: string) {
  globals[APP_BASE_GLOBAL] = appBase;
  const router = getRouter();
  router.update({
    basepath: '/',
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const { matches } = router.state;
  return {
    notFound: matches.some((match) => isNotFound(match.error)),
    routeId: matches.at(-1)?.routeId,
  };
}

describe('Apps gateway under a runtime mount', () => {
  it.each(['/apps', '/apps/'])(
    'renders the gateway at the mounted root %s after hydration',
    async (path) => {
      const result = await hydratedRouter('/apps', path);
      expect(result).toEqual({ notFound: false, routeId: '/$' });
      expect(SplatRoute.options.component).toBe(AppsGatewayPage);
    }
  );

  it.each(['/apps/unknown', '/apps/vi/unknown', '/appsx', '/other'])(
    'keeps %s a 404 under the mount',
    async (path) => {
      expect((await hydratedRouter('/apps', path)).notFound).toBe(true);
    }
  );

  it('serves the gateway at the host root and 404s unknown paths', async () => {
    expect(await hydratedRouter('', '/')).toEqual({
      notFound: false,
      routeId: '/',
    });
    expect((await hydratedRouter('', '/apps')).notFound).toBe(true);
    expect((await hydratedRouter('', '/unknown')).notFound).toBe(true);
  });
});
