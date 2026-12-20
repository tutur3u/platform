// @vitest-environment node
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { resolveBridgePage } from '@tuturuuu/start-bridge/start/page-render';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
}));

vi.mock('@/i18n/navigation', () => ({
  redirect: (...args: unknown[]) => mocks.redirect(...args),
}));

import IndexPage from './page';

const pages = [
  { file: 'root', pattern: '/', defaults: { locale: 'en' } },
] as const;

const modules = {
  root: {
    page: async () => ({ default: IndexPage }),
    layouts: [],
  },
};

describe('Storefront root page redirect', () => {
  it('redirects bare root to /demo when no query parameters are present', async () => {
    mocks.redirect.mockClear();
    await resolveBridgePage({ href: '/', pages, modules });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo',
      locale: 'en',
    });
  });

  it('preserves exact raw query bytes from the document Request URL on SSR', async () => {
    for (const [rawSearch, mangledHref, expectedLocale] of [
      ['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '/?a=3&b=2&space=a+b', 'en'],
      ['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '/vi?a=3&b=2', 'vi'],
      ['?', '/', 'en'],
      ['', '/', 'en'],
    ] as const) {
      mocks.redirect.mockClear();
      await withBridgeRequest(
        {
          request: new Request(`https://tuturuuu.com/storefront${rawSearch}`),
          appBase: '/storefront',
        },
        async () => {
          await resolveBridgePage({ href: mangledHref, pages, modules });
        }
      );
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: `/demo${rawSearch}`,
        locale: expectedLocale,
      });
    }
  });

  it('falls back to searchParams without leaking /_serverFn transport queries on client navigation', async () => {
    for (const transportUrl of [
      'https://tuturuuu.com/storefront/_serverFn/loadPage?payload=transport',
      'https://tuturuuu.com/storefront/_serverFn?payload=transport',
    ] as const) {
      mocks.redirect.mockClear();
      await withBridgeRequest(
        {
          request: new Request(transportUrl, { method: 'POST' }),
          appBase: '/storefront',
        },
        async () => {
          await resolveBridgePage({
            href: '/vi?tag=first&tag=second&space=a%20b',
            pages,
            modules,
          });
        }
      );
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: '/demo?tag=first&tag=second&space=a%20b',
        locale: 'vi',
      });
    }
  });

  it('falls back to searchParams when rendered without bridge request context', async () => {
    mocks.redirect.mockClear();
    await resolveBridgePage({
      href: '/vi?a=1&b=2&space=a%20b',
      pages,
      modules,
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?a=1&b=2&space=a%20b',
      locale: 'vi',
    });
  });
});
