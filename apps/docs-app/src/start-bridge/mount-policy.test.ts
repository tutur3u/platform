import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { matchPage } from '@tuturuuu/start-bridge/pages';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { pages } from './page-registry.bridge.gen';

// Only the production profile admits the apex mount; the config reads it
// once at import.
vi.hoisted(() => {
  process.env.VITE_DOCS_APP_NATIVE_PROFILE = 'production';
});

const mounts = { app: 'docs-app', rootHosts: [], ...config.mounts };
const resolve = (url: string) => resolveAppBase(new URL(url), mounts);

async function decorate(url: string) {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Docs response policy is required');
  return wrapResponse(new Response('body'), {
    request: new Request(url),
    env: {},
    mounts: config.mounts,
  });
}

describe('Docs start-bridge mount policy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('serves loopback addresses only in the running dev server', () => {
    const local = ['http://127.0.0.1:3000/acme', 'http://localhost:3000/acme'];
    for (const url of local) expect(resolve(url)).toBeNull();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const url of local)
      expect(resolve(url)).toEqual({ mode: 'root', basePath: '' });
    expect(resolve('http://foreign.example/acme')).toBeNull();
  });

  it('owns /docs on the platform apex and its subdomain at the root', () => {
    for (const path of ['/docs', '/docs/en', '/docs/vi/acme', '/docs/x/y/z'])
      expect(resolve(`https://tuturuuu.com${path}`)).toEqual({
        mode: 'mounted',
        basePath: '/docs',
      });
    expect(resolve('https://docs-app.tuturuuu.com/acme')).toEqual({
      mode: 'root',
      basePath: '',
    });
    for (const url of [
      'https://tuturuuu.com/docs-team',
      'https://tuturuuu.com/acme/documents',
      'https://tuturuuu.com/documents/doc-1',
      'https://docs.tuturuuu.com/docs',
    ])
      expect(resolve(url)).toBeNull();
  });

  it('runs the proxy on every mounted path, including dotted handles', () => {
    expect(config.mounts?.proxyAllMountedPaths).toBe(true);
    expect(config.mounts?.isolation).toEqual({ ownedCookies: ['NEXT_LOCALE'] });
  });

  it.each([
    'https://tuturuuu.com/docs',
    'https://tuturuuu.com/docs/en',
    'https://tuturuuu.com/docs/vi/acme/doc-1',
    'https://tuturuuu.com/docs/unknown-slug',
    'https://docs-app.tuturuuu.com/acme',
  ])('keeps %s out of search indexes', async (url) => {
    const response = await decorate(url);
    expect(response.headers.get('X-Robots-Tag')).toBe(
      'noindex, nofollow, nosnippet'
    );
    expect(response.headers.get('Link')).toBeNull();
  });
});

describe('Docs page routes under /docs', () => {
  it('serves only the entry, a workspace list and a document editor', () => {
    expect(matchPage(pages, '/')?.page.pattern).toBe('/');
    expect(matchPage(pages, '/acme')?.page.pattern).toBe('/[wsId]');
    expect(matchPage(pages, '/acme/doc-1')?.page.pattern).toBe(
      '/[wsId]/[documentId]'
    );
  });

  // A one-segment slug is a workspace handle that Web denies with 404, which
  // the list page renders as not-found (docs-api.test.ts).
  it.each(['/cli/install/macos', '/acme/doc-1/history', '/a/b/c/d'])(
    'leaves %s unmatched so the catch-all renders not-found',
    (path) => {
      expect(matchPage(pages, path)).toBeNull();
    }
  );
});
