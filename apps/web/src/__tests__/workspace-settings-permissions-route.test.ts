import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const getPermissions = vi.fn();
  const verifyHasSecrets = vi.fn();
  const verifySecret = vi.fn();
  const platformRoleMaybeSingle = vi.fn();
  const withSessionAuth = vi.fn(
    (
      handler: (
        request: NextRequest,
        context: {
          supabase: {
            from: ReturnType<typeof vi.fn>;
          };
          user: { email: string; id: string };
        },
        params: { wsId: string }
      ) => Promise<Response>
    ) =>
      async (
        request: NextRequest,
        routeContext?: {
          params?: Promise<{ wsId: string }> | { wsId: string };
        }
      ) =>
        handler(
          request,
          {
            supabase: {
              from: vi.fn((table: string) => {
                if (table !== 'platform_user_roles') {
                  throw new Error(`Unexpected table: ${table}`);
                }

                return {
                  select: vi.fn(() => ({
                    eq: vi.fn(() => ({
                      maybeSingle: platformRoleMaybeSingle,
                    })),
                  })),
                };
              }),
            },
            user: { email: 'agent@tuturuuu.com', id: 'user-1' },
          },
          routeContext?.params
            ? await Promise.resolve(routeContext.params)
            : { wsId: 'ws-1' }
        )
  );
  const serverLogger = {
    error: vi.fn(),
    warn: vi.fn(),
  };

  return {
    createAdminClient: vi.fn(),
    getUserById: vi.fn(),
    getPermissions,
    platformRoleMaybeSingle,
    serverLogger,
    verifySecret,
    verifyHasSecrets,
    withSessionAuth,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/utils/workspace-helper')>();
  return {
    ...actual,
    getPermissions: mocks.getPermissions,
    verifyHasSecrets: mocks.verifyHasSecrets,
    verifySecret: mocks.verifySecret,
  };
});

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: mocks.withSessionAuth,
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: mocks.serverLogger,
}));

function permissionsResult(wsId: string, permissions: string[]) {
  return {
    containsPermission: (permission: string) =>
      permissions.includes(permission),
    permissions,
    withoutPermission: (permission: string) =>
      !permissions.includes(permission),
    wsId,
  };
}

async function callRoute(wsId = 'ws-1') {
  const { GET } =
    await import('@/app/api/v1/workspaces/[wsId]/settings/permissions/route');

  return GET(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${wsId}/settings/permissions`
    ),
    {
      params: Promise.resolve({ wsId }),
    }
  );
}

async function callCheckRoute(
  permission = 'manage_workspace_settings',
  wsId = 'ws-1'
) {
  const { GET } =
    await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/permissions/check/route');

  return GET(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${wsId}/settings/permissions/check?permission=${permission}`
    ),
    {
      params: Promise.resolve({ wsId }),
    }
  );
}

async function callMemberSettingsRoute(wsId = 'ws-1') {
  const { GET } =
    await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/members/route');

  return GET(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${wsId}/settings/members`
    ),
    {
      params: Promise.resolve({ wsId }),
    }
  );
}

describe('workspace settings permissions route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({
      auth: { admin: { getUserById: mocks.getUserById } },
    });
    mocks.getUserById.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
          email: 'agent@tuturuuu.com',
          email_confirmed_at: '2026-01-01',
          identities: [{ provider: 'email', identity_data: {} }],
        },
      },
      error: null,
    });

    mocks.verifySecret.mockResolvedValue(false);
    mocks.verifyHasSecrets.mockResolvedValue(false);
    mocks.platformRoleMaybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(
        permissionsResult(
          wsId,
          wsId === ROOT_WORKSPACE_ID ? [] : ['manage_workspace_settings']
        )
      )
    );
  });

  it('preserves member permissions without staff grants when admin construction fails', async () => {
    const error = new Error('Admin client unavailable');
    mocks.createAdminClient.mockRejectedValueOnce(error);
    mocks.getPermissions.mockResolvedValue(
      permissionsResult(ROOT_WORKSPACE_ID, ['manage_workspace_settings'])
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await callRoute(ROOT_WORKSPACE_ID);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        manage_workspace_settings: true,
        is_tuturuuu_member: false,
        can_access_inquiries: false,
      });
      expect(log).toHaveBeenCalledWith(
        'Failed to resolve staff status for workspace permissions',
        error
      );
      expect(mocks.getUserById).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('rejects users without workspace access before checking secrets or root settings', async () => {
    mocks.getPermissions.mockResolvedValueOnce(null);

    const response = await callRoute();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Workspace access denied',
    });
    expect(mocks.getPermissions).toHaveBeenCalledTimes(1);
    expect(mocks.verifySecret).not.toHaveBeenCalled();
    expect(mocks.platformRoleMaybeSingle).not.toHaveBeenCalled();
  });

  it('returns read-only flags for a workspace member without assigned permissions', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(permissionsResult(wsId, []))
    );

    const response = await callRoute();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      manage_subscription: false,
      manage_workspace_members: false,
      manage_workspace_settings: false,
    });
  });

  it('returns full workspace flags for an effective creator member', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve({
        ...permissionsResult(wsId, []),
        membershipType: 'MEMBER',
        containsPermission: () => true,
        withoutPermission: () => false,
      })
    );

    const response = await callRoute();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      manage_subscription: true,
      manage_workspace_billing: true,
      manage_workspace_members: true,
      manage_workspace_roles: true,
      manage_workspace_settings: true,
      available: {
        billing: true,
        workspace_domains: true,
        workspace_members: true,
        workspace_roles: true,
        workspace_settings: true,
        workspace_sso: true,
      },
    });
  });

  it('returns false instead of denying a member permission check', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(permissionsResult(wsId, []))
    );

    const response = await callCheckRoute();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ hasPermission: false });
  });

  it('threads the authenticated app-session principal through settings permission reads', async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenNthCalledWith(1, {
      user: { email: 'agent@tuturuuu.com', id: 'user-1' },
      wsId: 'ws-1',
    });
    expect(mocks.getPermissions).toHaveBeenNthCalledWith(2, {
      user: { email: 'agent@tuturuuu.com', id: 'user-1' },
      wsId: ROOT_WORKSPACE_ID,
    });

    vi.resetModules();
    mocks.getPermissions.mockClear();
    const checkResponse = await callCheckRoute();

    expect(checkResponse.status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { email: 'agent@tuturuuu.com', id: 'user-1' },
      wsId: 'ws-1',
    });
  });

  it('threads the authenticated app-session principal through member settings reads', async () => {
    mocks.getPermissions.mockResolvedValue(
      permissionsResult('ws-1', ['manage_workspace_members'])
    );

    const response = await callMemberSettingsRoute();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ disableInvite: false });
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { email: 'agent@tuturuuu.com', id: 'user-1' },
      wsId: 'ws-1',
    });
  });

  it.each([
    ['manage_workspace_members', { maxMembers: 50, pending: 2, used: 48 }],
    ['manage_workspace_roles', undefined],
  ])(
    'shows the free places used to people with %s: %o',
    async (permission, freeMemberPlaces) => {
      mocks.getPermissions.mockResolvedValue(
        permissionsResult('ws-1', [permission])
      );
      const rpc = vi.fn().mockResolvedValue({
        data: [{ max_members: 50, pending: 2, used: 48 }],
        error: null,
      });
      mocks.createAdminClient.mockResolvedValue({ schema: () => ({ rpc }) });

      const response = await callMemberSettingsRoute();

      await expect(response.json()).resolves.toEqual({
        disableInvite: false,
        ...(freeMemberPlaces ? { freeMemberPlaces } : {}),
      });
      expect(rpc).toHaveBeenCalledTimes(freeMemberPlaces ? 1 : 0);
    }
  );

  it('requires both manage_api_keys and the ENABLE_API_KEYS secret for API key settings', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(
        permissionsResult(
          wsId,
          wsId === ROOT_WORKSPACE_ID ? [] : ['manage_api_keys']
        )
      )
    );
    mocks.verifySecret.mockResolvedValue(false);

    const disabledResponse = await callRoute();
    const disabledPayload = await disabledResponse.json();

    expect(disabledPayload.manage_api_keys).toBe(true);
    expect(disabledPayload.enable_api_keys).toBe(false);
    expect(disabledPayload.available.api_keys).toBe(false);

    vi.resetModules();
    mocks.verifySecret.mockResolvedValue(true);

    const enabledResponse = await callRoute();
    const enabledPayload = await enabledResponse.json();

    expect(enabledPayload.available.api_keys).toBe(true);
  });

  it.each([
    ['MEMBER', true],
    ['GUEST', false],
  ])('sets inquiries access for a root %s to %s', async (type, expected) => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve({ ...permissionsResult(wsId, []), membershipType: type })
    );

    const payload = await (await callRoute(ROOT_WORKSPACE_ID)).json();

    expect(payload.can_access_inquiries).toBe(expected);
    expect(payload.available.inquiries).toBe(expected);
  });

  it('exposes only web-owned permission-backed settings entries', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve({
        ...permissionsResult(
          wsId,
          wsId === ROOT_WORKSPACE_ID
            ? [
                'manage_subscription',
                'manage_user_report_templates',
                'manage_workspace_integrations',
                'manage_workspace_members',
                'manage_workspace_roles',
                'manage_workspace_secrets',
                'manage_workspace_settings',
              ]
            : [
                'manage_subscription',
                'manage_user_report_templates',
                'manage_workspace_integrations',
                'manage_workspace_members',
                'manage_workspace_roles',
                'manage_workspace_settings',
              ]
        ),
        membershipType: 'MEMBER',
      })
    );
    mocks.verifySecret.mockResolvedValue(true);
    mocks.platformRoleMaybeSingle.mockResolvedValue({
      data: { allow_discord_integrations: true },
      error: null,
    });

    const response = await callRoute(ROOT_WORKSPACE_ID);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.available).toMatchObject({
      api_keys: false,
      billing: true,
      inquiries: true,
      integrations: true,
      reports: true,
      secrets: true,
      usage: true,
      workspace_members: true,
      workspace_roles: true,
      workspace_settings: true,
      // Neither SSO nor domain permissions are granted here.
      workspace_sso: false,
      workspace_domains: false,
    });
    expect(payload.available).not.toHaveProperty('infrastructure');
    expect(payload.available).not.toHaveProperty('internal_projects');
    expect(payload.available).not.toHaveProperty('migrations');
    expect(payload.available).not.toHaveProperty('platform_billing');
    expect(payload.available).not.toHaveProperty('platform_roles');
  });

  it('does not expose infrastructure settings entries through the web permissions payload', async () => {
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(
        permissionsResult(
          wsId,
          wsId === ROOT_WORKSPACE_ID ? ['manage_external_projects'] : []
        )
      )
    );

    const response = await callRoute(ROOT_WORKSPACE_ID);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).not.toHaveProperty('can_manage_internal_projects');
    expect(payload).not.toHaveProperty('can_access_infrastructure');
    expect(payload.available).not.toHaveProperty('internal_projects');
    expect(payload.available).not.toHaveProperty('infrastructure');
  });
});
