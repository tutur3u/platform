// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  maybeBridgeRequest: vi.fn<() => { request: Request } | undefined>(
    () => undefined
  ),
  currentPageSearch: vi.fn<() => string | undefined>(() => undefined),
}));

vi.mock('@/i18n/navigation', () => ({
  redirect: (...args: unknown[]) => mocks.redirect(...args),
}));

vi.mock('@tuturuuu/start-bridge/request-context/reader', () => ({
  maybeBridgeRequest: () => mocks.maybeBridgeRequest(),
}));

vi.mock('@tuturuuu/start-bridge/start/page-params', async () => ({
  ...(await vi.importActual<
    typeof import('@tuturuuu/start-bridge/start/page-params')
  >('@tuturuuu/start-bridge/start/page-params')),
  currentPageSearch: () => mocks.currentPageSearch(),
}));

import IndexPage from './page';

describe('Storefront root page redirect', () => {
  it('redirects bare root to /demo when no query parameters are present', async () => {
    mocks.redirect.mockClear();
    mocks.currentPageSearch.mockReturnValue('');
    mocks.maybeBridgeRequest.mockReturnValue({
      request: new Request('https://tuturuuu.com/storefront'),
    });
    await IndexPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({}),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo',
      locale: 'en',
    });
  });

  it('prefers resolved page search over /_serverFn transport URL during client navigation', async () => {
    mocks.redirect.mockClear();
    mocks.currentPageSearch.mockReturnValue('?a=1&b=2&a=3&space=a%20b&q=a%2Fb');
    mocks.maybeBridgeRequest.mockReturnValue({
      request: new Request(
        'https://tuturuuu.com/storefront/_serverFn/render?payload=transport'
      ),
    });
    await IndexPage({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({
        a: ['1', '3'],
        b: '2',
        space: 'a b',
        q: 'a/b',
      }),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?a=1&b=2&a=3&space=a%20b&q=a%2Fb',
      locale: 'vi',
    });
  });

  it('preserves a bare ? from resolved page search', async () => {
    mocks.redirect.mockClear();
    mocks.currentPageSearch.mockReturnValue('?');
    mocks.maybeBridgeRequest.mockReturnValue({
      request: new Request('https://tuturuuu.com/storefront/_serverFn/render'),
    });
    await IndexPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({}),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?',
      locale: 'en',
    });
  });

  it('preserves exact raw duplicate key order and %20 encoding from the bridge request URL when page search is unset', async () => {
    mocks.redirect.mockClear();
    mocks.currentPageSearch.mockReturnValue(undefined);
    mocks.maybeBridgeRequest.mockReturnValue({
      request: new Request(
        'https://tuturuuu.com/storefront?a=1&b=2&a=3&space=a%20b&q=a%2Fb'
      ),
    });
    await IndexPage({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({
        a: ['1', '3'],
        b: '2',
        space: 'a b',
        q: 'a/b',
      }),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?a=1&b=2&a=3&space=a%20b&q=a%2Fb',
      locale: 'vi',
    });
  });

  it('falls back to searchParams with %20 encoding when bridge context is absent', async () => {
    mocks.redirect.mockClear();
    mocks.currentPageSearch.mockReturnValue(undefined);
    mocks.maybeBridgeRequest.mockReturnValue(undefined);
    await IndexPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({
        x: ['1', '2'],
        space: 'a b',
        q: 'a/b',
      }),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?x=1&x=2&space=a%20b&q=a%2Fb',
      locale: 'en',
    });
  });
});
