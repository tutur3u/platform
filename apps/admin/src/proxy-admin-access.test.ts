import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  hasSupportedSupabaseAuthCookie: vi.fn(),
  hasWebAppSessionTokenFromRequest: vi.fn(),
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: vi.fn(),
  runAdminAccessPageGate: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (_request: NextRequest, response: NextResponse) =>
    response,
  hasSupportedSupabaseAuthCookie: mocks.hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest: mocks.hasWebAppSessionTokenFromRequest,
}));

vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual<
    typeof import('../../../packages/auth/src/proxy/mfa-failure')
  >('../../../packages/auth/src/proxy/mfa-failure')),
  ...(await vi.importActual<
    typeof import('../../../packages/auth/src/proxy/redirect-path')
  >('../../../packages/auth/src/proxy/redirect-path')),
  consumeVerifyTokenRequest: vi.fn(async () => null),
  propagateAuthCookies: mocks.propagateAuthCookies,
  refreshAppSessionForRequest: mocks.refreshAppSessionForRequest,
}));

vi.mock('./lib/admin-access/page-gate', () => ({
  runAdminAccessPageGate: mocks.runAdminAccessPageGate,
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

vi.mock('next-intl/routing', () => ({
  defineRouting: (config: unknown) => config,
}));

vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({}),
}));

import { proxy } from './proxy';

const legacy = (path: string) =>
  new NextRequest(`https://infrastructure.tuturuuu.com${path}`);
const mounted = (path: string) =>
  new NextRequest(`https://tuturuuu.com/admin${path}`, {
    nextConfig: { basePath: '/admin' },
  });

describe('Admin access page gate in the proxy', () => {
  beforeEach(() => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(true);
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      claims: { sub: 'user-1' },
      ok: true,
      response: NextResponse.next(),
    });
    mocks.runAdminAccessPageGate.mockResolvedValue({ kind: 'continue' });
  });

  afterEach(() => vi.clearAllMocks());

  it('redirects a grantee off a page outside their sections', async () => {
    mocks.runAdminAccessPageGate.mockResolvedValue({
      kind: 'redirect',
      to: '/internal/deployments',
    });

    const response = await proxy(legacy('/internal/infrastructure?tab=x'));

    expect(mocks.runAdminAccessPageGate).toHaveBeenCalledWith({
      pathname: '/internal/infrastructure',
      prefetch: false,
      userId: 'user-1',
    });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://infrastructure.tuturuuu.com/internal/deployments'
    );
    expect(mocks.propagateAuthCookies).toHaveBeenCalledWith(
      expect.anything(),
      response
    );
  });

  it('keeps the Admin mount prefix on the grantee redirect', async () => {
    mocks.runAdminAccessPageGate.mockResolvedValue({
      kind: 'redirect',
      to: '/internal/costs',
    });

    const response = await proxy(mounted('/internal'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/admin/internal/costs'
    );
  });

  it('checks a bare section path as its root-workspace page', async () => {
    await proxy(mounted('/deployments'));

    expect(mocks.runAdminAccessPageGate).toHaveBeenCalledWith({
      pathname: '/internal/deployments',
      prefetch: false,
      userId: 'user-1',
    });
  });

  it('answers 503 instead of rendering when grants cannot be checked', async () => {
    mocks.runAdminAccessPageGate.mockResolvedValue({ kind: 'unavailable' });

    const response = await proxy(legacy('/internal/infrastructure'));

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('marks prefetches so they are not recorded as views', async () => {
    await proxy(
      new NextRequest('https://infrastructure.tuturuuu.com/internal/costs', {
        headers: { 'next-router-prefetch': '1' },
      })
    );
    await proxy(legacy('/internal/costs'));

    expect(
      mocks.runAdminAccessPageGate.mock.calls.map(([arg]) => arg.prefetch)
    ).toEqual([true, false]);
  });

  it('lets an allowed page continue to its own gates', async () => {
    const response = await proxy(legacy('/internal/deployments'));

    expect(response.headers.get('location')).toBeNull();
    expect(response.status).toBe(200);
  });

  it('never runs for signed-out or public requests', async () => {
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      error: 'No session',
      ok: false,
    });
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(false);

    await proxy(legacy('/internal/deployments'));
    await proxy(legacy('/login'));

    expect(mocks.runAdminAccessPageGate).not.toHaveBeenCalled();
  });
});
