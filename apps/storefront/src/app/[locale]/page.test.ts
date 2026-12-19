// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const redirectMock = vi.fn();

vi.mock('@/i18n/navigation', () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
}));

import IndexPage from './page';

describe('Storefront root page redirect', () => {
  it('redirects bare root to /demo when no query parameters are present', async () => {
    redirectMock.mockClear();
    await IndexPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({}),
    });
    expect(redirectMock).toHaveBeenCalledWith({ href: '/demo', locale: 'en' });
  });

  it('preserves repeated and encoded query parameters on /demo redirect', async () => {
    redirectMock.mockClear();
    await IndexPage({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({ x: ['1', '2'], q: 'a/b' }),
    });
    expect(redirectMock).toHaveBeenCalledWith({
      href: '/demo?x=1&x=2&q=a%2Fb',
      locale: 'vi',
    });
  });
});
