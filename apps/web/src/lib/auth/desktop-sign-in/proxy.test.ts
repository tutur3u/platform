import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { proxyDesktopSignInPage } from './proxy';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), open: false }));

vi.mock('./offer', () => ({
  isDesktopSignInOpen: async () => mocks.open,
}));
vi.mock('@tuturuuu/utils/required-mfa-api-session', () => ({
  guardBrowserApiSession: mocks.guard,
}));

const visit = (path: string, method = 'GET', cookie = '') =>
  proxyDesktopSignInPage(
    new NextRequest(`https://tuturuuu.com${path}`, {
      headers: { cookie },
      method,
    })
  );

describe('the page behind the proxy', () => {
  beforeEach(() => {
    mocks.open = false;
    mocks.guard.mockReset().mockResolvedValue(NextResponse.next());
  });

  it.each([
    '/native-integrity/desktop-sign-in',
    '/en/native-integrity/desktop-sign-in',
    '/vi/native-integrity/desktop-sign-in',
    '/native-integrity/desktop-sign-in/',
    '/native-integrity/desktop-sign-in/x',
  ])(
    'answers 404 at %s while closed, for every method, signed in or not',
    async (path) => {
      for (const method of [
        'GET',
        'HEAD',
        'POST',
        'PUT',
        'DELETE',
        'OPTIONS',
      ]) {
        for (const cookie of ['', 'sb-test-auth-token=x']) {
          const response = await visit(path, method, cookie);
          expect(response?.status).toBe(404);
          expect(response?.headers.getSetCookie()).toEqual([]);
        }
      }
      expect(mocks.guard).not.toHaveBeenCalled();
    }
  );

  it('lets only the exact path on while open', async () => {
    mocks.open = true;
    const response = await visit('/native-integrity/desktop-sign-in?state=x');
    expect(response?.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.guard).toHaveBeenCalledOnce();
    for (const path of [
      '/vi/native-integrity/desktop-sign-in',
      '/native-integrity/desktop-sign-in/x',
    ]) {
      expect((await visit(path))?.status).toBe(404);
    }
    expect(mocks.guard).toHaveBeenCalledOnce();
  });

  it.each([
    '/',
    '/desktop',
    '/native-integrity/desktop-sign-in-help',
    '/api/v1/auth/desktop-sign-in/approve',
    '/internal/desktop-sign-in',
  ])('leaves %s to the other rules', async (path) => {
    expect(await visit(path)).toBeNull();
  });
});
