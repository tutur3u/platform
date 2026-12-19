import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
import { CREDENTIAL_FREE_MOUNTS } from './forwarding-headers';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { type CacheLike, createHandler, type Env } from './worker';

class MemoryCache implements CacheLike {
  entries = new Map<string, Response>();
  async match(request: Request) {
    return this.entries.get(request.url)?.clone();
  }
  async put(request: Request, response: Response) {
    this.entries.set(request.url, response);
  }
}

/** The committed gateway config, without the apex activation batch. */
function committedConfig() {
  return readCommittedConfig(false) as {
    vars: Record<string, string>;
    services: Array<{ binding: string; service: string }>;
  };
}

function committedEnv() {
  const config = committedConfig();
  const mounted = vi.fn(async (request: Request) => new Response(request.url));
  const web = vi.fn(async () => new Response('web'));
  vi.stubGlobal('fetch', web);
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: config.vars.GATEWAY_MOUNTED_PATHS,
    MOUNT_STOREFRONT: { fetch: mounted },
  } as unknown as Env;
  return { config, env, mounted, web };
}

function handler() {
  const cache = new MemoryCache();
  return createHandler({ cache: () => cache, now: () => 0, manifest });
}

afterEach(() => vi.unstubAllGlobals());

describe('Storefront mount in the committed gateway config', () => {
  it('binds MOUNT_STOREFRONT to the Storefront Worker', () => {
    const { config } = committedEnv();
    expect(
      config.services.filter(({ binding }) => binding === 'MOUNT_STOREFRONT')
    ).toEqual([
      { binding: 'MOUNT_STOREFRONT', service: 'tuturuuu-storefront' },
    ]);
    expect(config.vars.GATEWAY_MOUNTED_PATHS.split(',')).toEqual(
      expect.arrayContaining(['/storefront', '/storefront/*'])
    );
  });

  it.each([
    '/storefront',
    '/storefront/',
    '/storefront/demo',
    '/storefront/demo/products/listing-1?ref=a%2Fb',
    '/storefront/demo/orders',
    '/storefront/assets/index-abc123.js',
    '/storefront/api/build-info',
    '/storefront/api/v1/inventory/storefronts/demo',
    '/storefront/verify-token?nextUrl=%2Fdemo%2Forders',
  ])('serves %s from the Storefront Worker, never Web', async (path) => {
    const { env, mounted, web } = committedEnv();
    const url = `https://tuturuuu.com${path}`;
    const response = await handler()(new Request(url), env);
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(await response.text()).toBe(url);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(web).not.toHaveBeenCalled();
  });

  // The gateway forwards the cookie header unchanged; the Worker's bridge
  // reduces the Supabase session (apps/storefront/cloudflare/mount-session.test.ts).
  it('forwards cookies to the Storefront Worker unchanged', async () => {
    expect(CREDENTIAL_FREE_MOUNTS.has('/storefront')).toBe(false);
    const { env, mounted } = committedEnv();
    const cookie = 'sb-abc-auth-token=secret; __Host-ttr_session=opaque';
    await handler()(
      new Request('https://tuturuuu.com/storefront/demo/orders', {
        headers: { cookie },
      }),
      env
    );
    expect(mounted.mock.calls[0]?.[0].headers.get('cookie')).toBe(cookie);
  });

  it.each(['/storefrontx', '/storefronts', '/products/storefront'])(
    'leaves the lookalike path %s with Web',
    async (path) => {
      const { env, mounted, web } = committedEnv();
      const response = await handler()(
        new Request(`https://tuturuuu.com${path}`),
        env
      );
      expect(await response.text()).toBe('web');
      expect(mounted).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledTimes(1);
    }
  );
});
