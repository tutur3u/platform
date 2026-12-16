// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasWorkspaceSetupAttempt,
  WORKSPACE_SETUP_ATTEMPT_COOKIE_NAME,
} from '../app/[locale]/(dashboard)/[wsId]/workspace-setup-cookie';

const {
  resolveMountedSharedSessionMock,
  consumeMountedSharedSessionMock,
  centralizedAuthProxyMock,
  getSatelliteAppSessionUserFromRequestMock,
  getWorkspaceDefaultWorkspaceMock,
} = vi.hoisted(() => ({
  resolveMountedSharedSessionMock: vi.fn(),
  consumeMountedSharedSessionMock: vi.fn(),
  centralizedAuthProxyMock: vi.fn(),
  getSatelliteAppSessionUserFromRequestMock: vi.fn<
    () => Promise<{ id: string } | null>
  >(async () => null),
  getWorkspaceDefaultWorkspaceMock: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  getMalformedSupabaseAuthCookieNames: () => [],
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => null),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  requestCarriesAppSessionCredential: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tuturuuu/auth/proxy')>();
  return {
    ...actual,
    createCentralizedAuthProxy: () => centralizedAuthProxyMock,
    createMountedAppAuth: (
      options: Parameters<typeof actual.createMountedAppAuth>[0]
    ) =>
      actual.createMountedAppAuth(options, {
        resolveMountedSharedSession: resolveMountedSharedSessionMock,
        consumeMountedSharedSession: consumeMountedSharedSessionMock,
      }),
  };
});
vi.mock('@tuturuuu/satellite/auth-request', () => ({
  getSatelliteAppSessionUserFromRequest:
    getSatelliteAppSessionUserFromRequestMock,
}));
vi.mock('./workspace', () => ({
  getWorkspaceDefaultWorkspace: getWorkspaceDefaultWorkspaceMock,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: vi.fn(),
  isWorkspaceUuidLiteral: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('./locale-proxy', () => ({
  handleLocale: vi.fn(() => NextResponse.next()),
}));

import { proxy } from '../proxy';

function mountedRequest(
  pathWithQuery: string,
  headers?: Record<string, string>
) {
  return new NextRequest(`https://tuturuuu.com/workspace${pathWithQuery}`, {
    headers,
    nextConfig: { basePath: '/workspace' },
  } as ConstructorParameters<typeof NextRequest>[1]);
}

beforeEach(() => {
  vi.clearAllMocks();
  centralizedAuthProxyMock.mockResolvedValue(NextResponse.next());
  consumeMountedSharedSessionMock.mockResolvedValue(NextResponse.next());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('workspace mounted shared-session auth', () => {
  it('preserves /workspace in MFA step-up redirects without calling centralized authProxy', async () => {
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: false,
      error: 'MFA required',
    });

    const response = await proxy(
      mountedRequest('/personal/settings?tab=general')
    );

    expect(centralizedAuthProxyMock).not.toHaveBeenCalled();
    expect(response.status).toBe(307);
    const location = response.headers.get('location');
    expect(location).not.toBeNull();
    const redirectUrl = new URL(location!);
    expect(redirectUrl.origin).toBe('https://tuturuuu.com');
    expect(redirectUrl.pathname).toBe('/login');
    expect(redirectUrl.searchParams.get('mfa')).toBe('required');

    const returnUrl = new URL(redirectUrl.searchParams.get('returnUrl') ?? '');
    expect(returnUrl.origin).toBe('https://tuturuuu.com');
    expect(returnUrl.pathname).toBe('/workspace/verify-token');
    expect(returnUrl.searchParams.get('nextUrl')).toBe(
      '/personal/settings?tab=general'
    );
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('redirects mounted /workspace/login to central Web /login with /workspace/verify-token returnUrl', async () => {
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: false,
      error: 'No session',
    });

    const response = await proxy(
      mountedRequest('/login?nextUrl=%2Fpersonal%2Fsettings')
    );

    expect(centralizedAuthProxyMock).not.toHaveBeenCalled();
    expect(response.status).toBe(307);
    const redirectUrl = new URL(response.headers.get('location')!);
    expect(redirectUrl.pathname).toBe('/login');
    const returnUrl = new URL(redirectUrl.searchParams.get('returnUrl') ?? '');
    expect(returnUrl.pathname).toBe('/workspace/verify-token');
    expect(returnUrl.searchParams.get('nextUrl')).toBe('/personal/settings');
  });

  it('returns 503 directly when mounted account assurance is unavailable', async () => {
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: false,
      error: 'Account assurance unavailable',
    });

    const response = await proxy(mountedRequest('/personal/settings'));

    expect(centralizedAuthProxyMock).not.toHaveBeenCalled();
    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps unauthenticated mount root public so the root 404 contract is preserved', async () => {
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: false,
      error: 'No session',
    });

    const response = await proxy(mountedRequest('/'));

    expect(centralizedAuthProxyMock).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps legacy subdomain requests on the centralized authProxy path', async () => {
    const req = new NextRequest(
      'https://workspace.tuturuuu.com/personal/settings'
    );
    await proxy(req);

    expect(resolveMountedSharedSessionMock).not.toHaveBeenCalled();
    expect(centralizedAuthProxyMock).toHaveBeenCalledOnce();
  });

  it('uses a fixed setup-attempt cookie name matched to workspace ID', () => {
    expect(WORKSPACE_SETUP_ATTEMPT_COOKIE_NAME).toBe('ws-setup-attempted');
    expect(hasWorkspaceSetupAttempt('ws-1', 'ws-1')).toBe(true);
    expect(hasWorkspaceSetupAttempt('ws-1', 'ws-2')).toBe(false);
    expect(hasWorkspaceSetupAttempt(undefined, 'ws-1')).toBe(false);
  });

  it('preserves /workspace on default-workspace redirect from mount root', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://demo.supabase.co');
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });
    getSatelliteAppSessionUserFromRequestMock.mockResolvedValue({
      id: 'user-1',
    });
    getWorkspaceDefaultWorkspaceMock.mockResolvedValue({
      id: 'ws-personal-1',
      personal: true,
    });

    const response = await proxy(
      mountedRequest('/?settingsTab=security&ignored=1', {
        cookie: 'sb-demo-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJ0b2sifQ',
      })
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/workspace/personal?settingsTab=security'
    );
  });

  it('preserves /workspace on /home, root-workspace UUID, and localized reserved redirects', async () => {
    resolveMountedSharedSessionMock.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });

    const homeRes = await proxy(mountedRequest('/home'));
    expect(homeRes.status).toBe(307);
    expect(homeRes.headers.get('location')).toBe(
      'https://tuturuuu.com/workspace?no-redirect=1'
    );

    const rootWsRes = await proxy(
      mountedRequest('/00000000-0000-0000-0000-000000000000/settings?tab=1')
    );
    expect(rootWsRes.status).toBe(307);
    expect(rootWsRes.headers.get('location')).toBe(
      'https://tuturuuu.com/workspace/internal/settings?tab=1'
    );

    const reservedRes = await proxy(mountedRequest('/en/~offline?from=1'));
    expect(reservedRes.status).toBe(307);
    expect(reservedRes.headers.get('location')).toBe(
      'https://tuturuuu.com/workspace/~offline?from=1'
    );
  });
});
