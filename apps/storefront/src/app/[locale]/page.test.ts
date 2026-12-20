// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  maybeBridgeRequest: vi.fn<() => { request: Request } | undefined>(
    () => undefined
  ),
}));

vi.mock('@/i18n/navigation', () => ({
  redirect: (...args: unknown[]) => mocks.redirect(...args),
}));

vi.mock('@tuturuuu/start-bridge/request-context/reader', () => ({
  maybeBridgeRequest: () => mocks.maybeBridgeRequest(),
}));

import IndexPage from './page';

describe('Storefront root page redirect', () => {
  it('redirects bare root to /demo when no query parameters are present', async () => {
    mocks.redirect.mockClear();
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

  it('preserves exact raw duplicate key order and %20 encoding from the bridge request URL', async () => {
    mocks.redirect.mockClear();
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

  it('falls back to searchParams when bridge request context is absent', async () => {
    mocks.redirect.mockClear();
    mocks.maybeBridgeRequest.mockReturnValue(undefined);
    await IndexPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({ x: ['1', '2'], q: 'a/b' }),
    });
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/demo?x=1&x=2&q=a%2Fb',
      locale: 'en',
    });
  });
});
