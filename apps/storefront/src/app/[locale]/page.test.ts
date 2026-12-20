// @vitest-environment node
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { resolvePageLocation } from '@tuturuuu/start-bridge/start/page-location';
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

describe('Storefront root page redirect through real bridge render and location paths', () => {
  it('redirects bare root to /demo when no query parameters are present', async () => {
    mocks.redirect.mockClear();
    await resolveBridgePage({ href: '/', pages, modules });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo',
      locale: 'en',
    });
  });

  it('preserves interleaved duplicate keys, %20 escapes, and bare ? across resolveBridgePage with NO bridge request context', async () => {
    for (const [href, expectedHref, expectedLocale] of [
      [
        '/vi?a=1&b=2&a=3&space=a%20b&q=a%2Fb',
        '/demo?a=1&b=2&a=3&space=a%20b&q=a%2Fb',
        'vi',
      ],
      ['/?', '/demo?', 'en'],
    ] as const) {
      mocks.redirect.mockClear();
      await resolveBridgePage({ href, pages, modules });
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: expectedHref,
        locale: expectedLocale,
      });
    }
  });

  it('recovers raw incoming Request query on SSR when TanStack passes a re-serialized href', async () => {
    for (const [rawSearch, mangledHref] of [
      ['?a=1&b=2&a=3&space=a%20b&q=a%2Fb', '/?a=3&b=2&space=a+b'],
      ['?', '/'],
    ] as const) {
      mocks.redirect.mockClear();
      await withBridgeRequest(
        {
          request: new Request(`https://tuturuuu.com/storefront${rawSearch}`),
          appBase: '/storefront',
        },
        async () => {
          const located = await resolvePageLocation(mangledHref);
          await resolveBridgePage({ href: located, pages, modules });
        }
      );
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: `/demo${rawSearch}`,
        locale: 'en',
      });
    }
  });

  it('preserves raw interleaved query and bare ? across /_serverFn client navigation through proxy', async () => {
    for (const rawSearch of [
      '?a=1&b=2&a=3&space=a%20b&q=a%2Fb',
      '?',
    ] as const) {
      mocks.redirect.mockClear();
      await withBridgeRequest(
        {
          request: new Request(
            'https://tuturuuu.com/storefront/_serverFn/loadPage?payload=transport',
            { method: 'POST' }
          ),
          appBase: '/storefront',
        },
        async () => {
          const located = await resolvePageLocation(`/vi${rawSearch}`, {
            serverFnBase: '/_serverFn',
            proxy: async () => NextResponse.next(),
          });
          await resolveBridgePage({ href: located, pages, modules });
        }
      );
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: `/demo${rawSearch}`,
        locale: 'vi',
      });
    }
  });
});
