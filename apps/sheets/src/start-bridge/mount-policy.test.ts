import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { matchPage } from '@tuturuuu/start-bridge/pages';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { pages } from './page-registry.bridge.gen';

// Only the production profile admits the apex mount; the config reads it
// once at import.
vi.hoisted(() => {
  process.env.VITE_SHEETS_NATIVE_PROFILE = 'production';
});

const mounts = { app: 'sheets', rootHosts: [], ...config.mounts };
const resolve = (url: string) => resolveAppBase(new URL(url), mounts);

async function decorate(url: string, headers?: HeadersInit) {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Sheets response policy is required');
  return wrapResponse(new Response('body', { headers }), {
    request: new Request(url),
    env: {},
    mounts: config.mounts,
  });
}

describe('Sheets start-bridge mount policy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('serves loopback addresses only in the running dev server', () => {
    const local = ['http://127.0.0.1:3000/acme', 'http://localhost:3000/acme'];
    for (const url of local) expect(resolve(url)).toBeNull();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const url of local)
      expect(resolve(url)).toEqual({ mode: 'root', basePath: '' });
    expect(resolve('http://foreign.example/acme')).toBeNull();
  });

  it('owns /sheets on the platform apex and its subdomain at the root', () => {
    for (const path of ['/sheets', '/sheets/en', '/sheets/vi/acme'])
      expect(resolve(`https://tuturuuu.com${path}`)).toEqual({
        mode: 'mounted',
        basePath: '/sheets',
      });
    expect(resolve('https://sheets.tuturuuu.com/acme')).toEqual({
      mode: 'root',
      basePath: '',
    });
    for (const url of [
      'https://tuturuuu.com/sheets-team',
      'https://tuturuuu.com/acme/sheets',
      'https://example.com/sheets',
    ])
      expect(resolve(url)).toBeNull();
  });

  it('runs the proxy on every mounted path and owns only its locale cookie', () => {
    expect(config.mounts?.proxyAllMountedPaths).toBe(true);
    expect(config.mounts?.isolation).toEqual({ ownedCookies: ['NEXT_LOCALE'] });
  });

  it.each([
    'https://tuturuuu.com/sheets',
    'https://tuturuuu.com/sheets/vi/acme/item-1',
    'https://tuturuuu.com/sheets/unknown-slug',
    'https://sheets.tuturuuu.com/acme',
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

describe('Sheets page routes under /sheets', () => {
  it.each([
    ['/', '/'],
    ['/acme', '/[wsId]'],
    ['/acme/new', '/[wsId]/new'],
    ['/acme/item-1', '/[wsId]/[itemId]'],
  ])('serves %s with %s', (path, pattern) => {
    expect(matchPage(pages, path)?.page.pattern).toBe(pattern);
  });

  it.each(['/acme/item-1/history', '/a/b/c/d'])(
    'leaves %s unmatched so the catch-all renders not-found',
    (path) => {
      expect(matchPage(pages, path)).toBeNull();
    }
  );
});
