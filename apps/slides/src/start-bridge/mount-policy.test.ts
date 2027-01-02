import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { matchPage } from '@tuturuuu/start-bridge/pages';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { pages } from './page-registry.bridge.gen';

// Only the production profile admits the apex mount; the config reads it
// once at import.
vi.hoisted(() => {
  process.env.VITE_SLIDES_NATIVE_PROFILE = 'production';
});

const mounts = { app: 'slides', rootHosts: [], ...config.mounts };
const resolve = (url: string) => resolveAppBase(new URL(url), mounts);

async function decorate(url: string, headers?: HeadersInit) {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Slides response policy is required');
  return wrapResponse(new Response('body', { headers }), {
    request: new Request(url),
    env: {},
    mounts: config.mounts,
  });
}

describe('Slides start-bridge mount policy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('serves loopback addresses only in the running dev server', () => {
    const local = ['http://127.0.0.1:3000/acme', 'http://localhost:3000/acme'];
    for (const url of local) expect(resolve(url)).toBeNull();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const url of local)
      expect(resolve(url)).toEqual({ mode: 'root', basePath: '' });
    expect(resolve('http://foreign.example/acme')).toBeNull();
  });

  it('owns /slides on the platform apex and its subdomain at the root', () => {
    for (const path of ['/slides', '/slides/en', '/slides/vi/acme'])
      expect(resolve(`https://tuturuuu.com${path}`)).toEqual({
        mode: 'mounted',
        basePath: '/slides',
      });
    expect(resolve('https://slides.tuturuuu.com/acme')).toEqual({
      mode: 'root',
      basePath: '',
    });
    for (const url of [
      'https://tuturuuu.com/slides-team',
      'https://tuturuuu.com/acme/slides',
      'https://example.com/slides',
    ])
      expect(resolve(url)).toBeNull();
  });

  it('runs the proxy on every mounted path and owns only its locale cookie', () => {
    expect(config.mounts?.proxyAllMountedPaths).toBe(true);
    expect(config.mounts?.isolation).toEqual({ ownedCookies: ['NEXT_LOCALE'] });
  });

  it.each([
    'https://tuturuuu.com/slides',
    'https://tuturuuu.com/slides/vi/acme/deck-1',
    'https://tuturuuu.com/slides/unknown-slug',
    'https://slides.tuturuuu.com/acme',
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

describe('Slides page routes under /slides', () => {
  it.each([
    ['/', '/'],
    ['/acme', '/[wsId]'],
    ['/acme/new', '/[wsId]/new'],
    ['/acme/item-1', '/[wsId]/[itemId]'],
    ['/acme/deck-1/present', '/[wsId]/[itemId]/present'],
  ])('serves %s with %s', (path, pattern) => {
    expect(matchPage(pages, path)?.page.pattern).toBe(pattern);
  });

  it.each(['/acme/deck-1/history', '/a/b/c/d'])(
    'leaves %s unmatched so the catch-all renders not-found',
    (path) => {
      expect(matchPage(pages, path)).toBeNull();
    }
  );
});
