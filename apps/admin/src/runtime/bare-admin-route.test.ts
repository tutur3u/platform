// @vitest-environment node
import { matchPage } from '@tuturuuu/start-bridge/pages';
import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pages } from '../start-bridge/page-registry.bridge.gen';
import { resolveBareAdminSectionPath } from './bare-admin-route';

const mocks = vi.hoisted(() => ({
  clearSupabaseAuthCookies: vi.fn(
    (_request: NextRequest, response: NextResponse) => response
  ),
  consumeVerifyTokenRequest: vi.fn(),
  guardApiProxyRequest: vi.fn(),
  hasAuthenticatedBearerToken: vi.fn(),
  hasSupportedSupabaseAuthCookie: vi.fn(),
  hasWebAppSessionTokenFromRequest: vi.fn(),
  isTrustedProxyBypassRequest: vi.fn(),
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: vi.fn(),
}));

// The grant lookup needs a database; the access gate has its own suite.
vi.mock('../lib/admin-access/page-gate', () => ({
  runAdminAccessPageGate: async () => ({ kind: 'continue' }),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (
    ...args: Parameters<typeof mocks.clearSupabaseAuthCookies>
  ) => mocks.clearSupabaseAuthCookies(...args),
  hasSupportedSupabaseAuthCookie: (
    ...args: Parameters<typeof mocks.hasSupportedSupabaseAuthCookie>
  ) => mocks.hasSupportedSupabaseAuthCookie(...args),
  hasWebAppSessionTokenFromRequest: (
    ...args: Parameters<typeof mocks.hasWebAppSessionTokenFromRequest>
  ) => mocks.hasWebAppSessionTokenFromRequest(...args),
}));

vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual<
    typeof import('../../../../packages/auth/src/proxy/mfa-failure')
  >('../../../../packages/auth/src/proxy/mfa-failure')),
  ...(await vi.importActual<
    typeof import('../../../../packages/auth/src/proxy/redirect-path')
  >('../../../../packages/auth/src/proxy/redirect-path')),
  consumeVerifyTokenRequest: (
    ...args: Parameters<typeof mocks.consumeVerifyTokenRequest>
  ) => mocks.consumeVerifyTokenRequest(...args),
  propagateAuthCookies: (
    ...args: Parameters<typeof mocks.propagateAuthCookies>
  ) => mocks.propagateAuthCookies(...args),
  refreshAppSessionForRequest: (
    ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
  ) => mocks.refreshAppSessionForRequest(...args),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
  hasAuthenticatedBearerToken: (
    ...args: Parameters<typeof mocks.hasAuthenticatedBearerToken>
  ) => mocks.hasAuthenticatedBearerToken(...args),
  isTrustedProxyBypassRequest: (
    ...args: Parameters<typeof mocks.isTrustedProxyBypassRequest>
  ) => mocks.isTrustedProxyBypassRequest(...args),
}));

import { proxy } from '../proxy';

describe('resolveBareAdminSectionPath', () => {
  it.each([
    ['/deployments', '/internal/deployments'],
    ['/deployments/', '/internal/deployments'],
    ['/production', '/internal/production'],
    ['/roadmap', '/internal/roadmap'],
    ['/monitoring/logs', '/internal/monitoring/logs'],
    ['/fleet/jobs/12345', '/internal/fleet/jobs/12345'],
    ['/changelog/new', '/internal/changelog/new'],
    ['/workspaces/without-managers', '/internal/workspaces/without-managers'],
  ])('maps bare admin route %s to %s', (input, expected) => {
    expect(resolveBareAdminSectionPath(input)).toBe(expected);
  });

  it.each([
    '/',
    '/internal',
    '/internal/deployments',
    '/INTERNAL/deployments',
    '/root',
    '/root/deployments',
    '/personal',
    `/${ROOT_WORKSPACE_ID}/deployments`,
    '/00000000-0000-4000-8000-000000000001/email-blacklist',
    '/other-workspace',
    '/other-workspace/deployments',
    '/does-not-exist',
    '/login',
    '/verify-token',
    '/api/v1/infrastructure/deployment-feed',
    '/_next/static/chunk.js',
    '/_serverFn/action',
    '/deployments/..',
    '/%2e%2e/deployments',
    '/deployments%2f..',
    '/deployments\\x',
    '/deployments\u0000',
  ])('leaves %s untouched', (input) => {
    expect(resolveBareAdminSectionPath(input)).toBeNull();
  });
});

describe('mounted /admin/deployments proxy routing', () => {
  beforeEach(() => {
    mocks.consumeVerifyTokenRequest.mockResolvedValue(null);
    mocks.guardApiProxyRequest.mockResolvedValue(null);
    mocks.hasAuthenticatedBearerToken.mockReturnValue(false);
    mocks.isTrustedProxyBypassRequest.mockReturnValue(false);
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(false);
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: true,
      claims: { sub: 'root-admin-1', email: 'owner@tuturuuu.com' },
      refreshed: false,
      response: NextResponse.next(),
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('redirects a signed-out visitor on /admin/deployments to login before rewriting', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'Shared session unavailable',
    });

    const response = await proxy(
      new NextRequest('https://tuturuuu.com/admin/deployments?env=production', {
        nextConfig: { basePath: '/admin' },
      })
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/admin/login?next=%2Fdeployments%3Fenv%3Dproduction'
    );
  });

  it('rewrites an authenticated /admin/deployments request to the root-workspace deployments page', async () => {
    const response = await proxy(
      new NextRequest(
        'https://tuturuuu.com/admin/deployments?env=production&q=web',
        {
          headers: { cookie: 'NEXT_LOCALE=en' },
          nextConfig: { basePath: '/admin' },
        }
      )
    );

    expect(response.status).toBe(200);
    const rewrite = response.headers.get('x-middleware-rewrite');
    expect(rewrite).toBe(
      'https://tuturuuu.com/admin/en/internal/deployments?env=production&q=web'
    );

    // Prove the rewritten path lands on the real root-workspace deployments route.
    const target = new URL(rewrite as string);
    const appPath = target.pathname.replace(/^\/admin\/(?:en|vi)/u, '');
    const matched = matchPage(pages, appPath);
    expect(matched?.page.pattern).toBe('/[wsId]/deployments');
    expect(matched?.params.wsId).toBe('internal');
    expect(resolveWorkspaceId(matched?.params.wsId as string)).toBe(
      ROOT_WORKSPACE_ID
    );
  });

  it('keeps an explicit non-root workspace path unrewritten so the layout rejects it', async () => {
    const response = await proxy(
      new NextRequest(
        'https://tuturuuu.com/admin/00000000-0000-4000-8000-000000000001/email-blacklist',
        {
          headers: { cookie: 'NEXT_LOCALE=en' },
          nextConfig: { basePath: '/admin' },
        }
      )
    );

    const rewrite = response.headers.get('x-middleware-rewrite');
    expect(rewrite).toBe(
      'https://tuturuuu.com/admin/en/00000000-0000-4000-8000-000000000001/email-blacklist'
    );
    const appPath = new URL(rewrite as string).pathname.replace(
      /^\/admin\/(?:en|vi)/u,
      ''
    );
    const matched = matchPage(pages, appPath);
    expect(resolveWorkspaceId(matched?.params.wsId as string)).not.toBe(
      ROOT_WORKSPACE_ID
    );
  });

  it('keeps an unknown bare path unrewritten so the layout rejects it with 404', async () => {
    const response = await proxy(
      new NextRequest('https://tuturuuu.com/admin/does-not-exist', {
        headers: { cookie: 'NEXT_LOCALE=en' },
        nextConfig: { basePath: '/admin' },
      })
    );

    const rewrite = response.headers.get('x-middleware-rewrite');
    expect(rewrite).toBe('https://tuturuuu.com/admin/en/does-not-exist');
  });
});
