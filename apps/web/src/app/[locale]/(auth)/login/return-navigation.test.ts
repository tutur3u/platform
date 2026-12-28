import { afterEach, describe, expect, it, vi } from 'vitest';
import { navigateLoginReturn } from './return-url-helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('returning after sign-in', () => {
  function go(path: string) {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    const router = { push: vi.fn(), refresh: vi.fn() };
    navigateLoginReturn(router, path);
    return { assign, router };
  }

  it.each([
    '/api/cli/auth/start?state=abc',
    '/api/v1/sso/saml/client-1/sso?a=b',
  ])('loads %s as a page', (path) => {
    const { assign, router } = go(path);
    expect(assign).toHaveBeenCalledExactlyOnceWith(path);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps app pages in the app', () => {
    const { assign, router } = go('/personal');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/personal');
    expect(assign).not.toHaveBeenCalled();
  });
});
