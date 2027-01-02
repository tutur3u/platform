import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { matchPage } from '@tuturuuu/start-bridge/pages';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { pages } from './page-registry.bridge.gen';

// Only the production profile admits the apex mount; the config reads it
// once at import.
vi.hoisted(() => {
  process.env.VITE_WIKI_NATIVE_PROFILE = 'production';
});

const mounts = { app: 'wiki', rootHosts: [], ...config.mounts };
const resolve = (url: string) => resolveAppBase(new URL(url), mounts);

async function decorate(url: string, headers?: HeadersInit) {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Wiki response policy is required');
  return wrapResponse(new Response('body', { headers }), {
    request: new Request(url),
    env: {},
    mounts: config.mounts,
  });
}

describe('Wiki start-bridge mount policy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('serves loopback addresses only in the running dev server', () => {
    const local = ['http://127.0.0.1:3000/acme', 'http://localhost:3000/acme'];
    for (const url of local) expect(resolve(url)).toBeNull();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const url of local)
      expect(resolve(url)).toEqual({ mode: 'root', basePath: '' });
    expect(resolve('http://foreign.example/acme')).toBeNull();
  });

  it('owns /wiki on the platform apex and its subdomain at the root', () => {
    for (const path of ['/wiki', '/wiki/en', '/wiki/vi/acme'])
      expect(resolve(`https://tuturuuu.com${path}`)).toEqual({
        mode: 'mounted',
        basePath: '/wiki',
      });
    expect(resolve('https://wiki.tuturuuu.com/acme')).toEqual({
      mode: 'root',
      basePath: '',
    });
    for (const url of [
      'https://tuturuuu.com/wiki-team',
      'https://tuturuuu.com/acme/wiki',
      'https://example.com/wiki',
    ])
      expect(resolve(url)).toBeNull();
  });

  it('runs the proxy on every mounted path and owns only its locale cookie', () => {
    expect(config.mounts?.proxyAllMountedPaths).toBe(true);
    expect(config.mounts?.isolation).toEqual({ ownedCookies: ['NEXT_LOCALE'] });
  });

  it.each([
    'https://tuturuuu.com/wiki',
    'https://tuturuuu.com/wiki/vi/acme/handbook/a',
    'https://tuturuuu.com/wiki/unknown-slug',
    'https://wiki.tuturuuu.com/acme',
  ])('keeps %s private', async (url) => {
    const response = await decorate(url, {
      'Cache-Control': 'public, max-age=3600',
      'X-Robots-Tag': 'index, follow',
    });
    expect(response.headers.get('X-Robots-Tag')).toBe(
      'noindex, nofollow, nosnippet'
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Link')).toBeNull();
  });
});

describe('Wiki page routes under /wiki', () => {
  it.each([
    ['/', '/'],
    ['/acme', '/[wsId]'],
    ['/acme/handbook', '/[wsId]/[space]'],
    ['/acme/handbook/a/b', '/[wsId]/[space]/[...path]'],
    ['/acme/-/site', '/[wsId]/-/site'],
    ['/acme/-/site/entry-1', '/[wsId]/-/site/[entryId]'],
  ])('serves %s with %s', (path, pattern) => {
    expect(matchPage(pages, path)?.page.pattern).toBe(pattern);
  });
});
