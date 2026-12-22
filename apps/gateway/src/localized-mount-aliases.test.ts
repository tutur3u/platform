import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { webRouteTable } from './web-route-table';
import { createHandler, type Env } from './worker';

const { vars, services } = readCommittedConfig(false) as {
  vars: Record<string, string>;
  services: Array<{ binding: string; service: string }>;
};
const mountedPaths = (vars.GATEWAY_MOUNTED_PATHS ?? '').split(',');

/**
 * Mounted apps whose bare path is also a localized Web page. Web's page opens
 * its own `/<workspace>/<app>`, so `/vi/<app>` left with Web lands on, for
 * example, `/personal/whiteboards` instead of `/whiteboards/personal`.
 */
const apps = webRouteTable.routes
  .filter(({ localized, pattern }) => localized && /^\/[a-z]+$/u.test(pattern))
  .map(({ pattern }) => pattern.slice(1))
  .filter((app) => mountedPaths.includes(`/${app}`));

function gateway() {
  const web = vi.fn(async () => new Response('web'));
  vi.stubGlobal('fetch', web);
  const mounts = Object.fromEntries(
    services
      .filter(({ binding }) => binding.startsWith('MOUNT_'))
      .map(({ binding }) => [
        binding,
        {
          fetch: async (request: Request) =>
            new Response(`${binding} ${new URL(request.url).pathname}`),
        },
      ])
  );
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: vars.GATEWAY_MOUNTED_PATHS,
    ...mounts,
  } as unknown as Env;
  const handle = createHandler({
    cache: () => ({
      async match() {
        return undefined;
      },
      async put() {},
    }),
    manifest,
    now: () => 0,
  });
  return {
    web,
    get: (url: string) => handle(new Request(url), env),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('locale aliases of mounted apps that Web also has a page for', () => {
  it('covers the apps with the shared path pattern', () => {
    expect(apps).toEqual(
      expect.arrayContaining(['docs', 'sheets', 'slides', 'whiteboards'])
    );
  });

  it.each(
    apps.flatMap((app) => ['en', 'vi'].map((locale) => [app, locale] as const))
  )('opens /%s for its %s alias, never the Web page', async (app, locale) => {
    const { get, web } = gateway();
    for (const slash of ['', '/']) {
      const alias = await get(
        `https://tuturuuu.com/${locale}/${app}${slash}?ref=x`
      );
      expect(alias.status).toBe(308);
      expect(alias.headers.get('Cache-Control')).toBe('no-store');
      const location = alias.headers.get('Location');
      expect(location).toBe(`https://tuturuuu.com/${app}/${locale}?ref=x`);
      expect(await (await get(location!)).text()).toBe(
        `MOUNT_${app.toUpperCase()} /${app}/${locale}`
      );
    }
    expect(web).not.toHaveBeenCalled();
  });

  it.each(apps)('serves /%s itself from the mount', async (app) => {
    const { get, web } = gateway();
    const response = await get(`https://tuturuuu.com/${app}`);
    expect(await response.text()).toBe(`MOUNT_${app.toUpperCase()} /${app}`);
    expect(web).not.toHaveBeenCalled();
  });
});
