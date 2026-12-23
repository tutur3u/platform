import {
  ENABLE_CMS_GAMES_CONFIG_ID,
  ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID,
  VERSION_PAGE_CONFIG_IDS,
} from '@tuturuuu/internal-api/workspace-configs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_VERSION_POLICY_CONFIG_KEYS,
  WEB_OTP_ENABLED_CONFIG_KEY,
} from '@/lib/mobile-version-policy';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  getWorkspaceConfig: vi.fn(),
  createAdminClient: vi.fn(),
  requireWorkspaceExternalProjectAccess: vi.fn(),
  resolveFinanceRouteAuthContext: vi.fn(),
  resolveWorkspaceRouteAccess: vi.fn(),
  serverLogger: {
    error: vi.fn(),
  },
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

vi.mock('@/lib/external-projects/access', () => ({
  requireWorkspaceExternalProjectAccess: (
    ...args: Parameters<typeof mocks.requireWorkspaceExternalProjectAccess>
  ) => mocks.requireWorkspaceExternalProjectAccess(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: (
    ...args: Parameters<typeof mocks.resolveFinanceRouteAuthContext>
  ) => mocks.resolveFinanceRouteAuthContext(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: mocks.serverLogger,
}));

vi.mock('@/lib/workspace-helper', () => ({
  getWorkspaceConfig: (...args: Parameters<typeof mocks.getWorkspaceConfig>) =>
    mocks.getWorkspaceConfig(...args),
}));

vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: (
    ...args: Parameters<typeof mocks.resolveWorkspaceRouteAccess>
  ) => mocks.resolveWorkspaceRouteAccess(...args),
}));

function createAdmin() {
  const eqId = vi.fn(async () => ({ error: null }));
  const eqWsId = vi.fn(() => ({ eq: eqId }));
  const upsert = vi.fn(() => ({ eq: eqWsId }));
  const from = vi.fn(() => ({ upsert }));

  return {
    admin: { from },
    eqId,
    eqWsId,
    from,
    upsert,
  };
}

function chain(result: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq']) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = vi.fn(async () => result);
  return query;
}

function createSettingsAdmin({
  walletResult = {
    data: { id: '11111111-1111-4111-8111-111111111111' },
    error: null,
  },
}: {
  walletResult?: unknown;
} = {}) {
  const eqId = vi.fn(async () => ({ error: null }));
  const eqWsId = vi.fn(() => ({ eq: eqId }));
  const upsert = vi.fn(() => ({ eq: eqWsId }));
  const walletQuery = chain(walletResult);
  const from = vi.fn((table: string) => {
    if (table === 'workspace_configs') return { upsert };
    return chain({ data: null, error: null });
  });
  const privateFrom = vi.fn((table: string) => {
    if (table === 'workspace_wallets') return walletQuery;
    return chain({ data: null, error: null });
  });

  return {
    admin: { from, schema: vi.fn(() => ({ from: privateFrom })) },
    eqId,
    eqWsId,
    from,
    privateFrom,
    upsert,
    walletQuery,
  };
}

function mockFinanceAccess(sbAdmin: unknown) {
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: 'normalized-ws',
      permissions: {
        withoutPermission: vi.fn(() => false),
      },
      sbAdmin,
    },
    response: null,
  });
}

describe('workspace settings route CMS config access', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    const admin = createAdmin();
    mocks.requireWorkspaceExternalProjectAccess.mockResolvedValue({
      admin: admin.admin,
      normalizedWorkspaceId: 'normalized-ws',
      ok: true,
    });
    mocks.getWorkspaceConfig.mockResolvedValue('true');
  });

  it('reads ENABLE_CMS_GAMES through external project access', async () => {
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        `http://localhost/api/v1/workspaces/ws-1/settings/${ENABLE_CMS_GAMES_CONFIG_ID}`
      ),
      {
        params: Promise.resolve({
          configId: ENABLE_CMS_GAMES_CONFIG_ID,
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ value: 'true' });
    expect(mocks.requireWorkspaceExternalProjectAccess).toHaveBeenCalledWith({
      mode: 'read',
      request: expect.any(Request),
      wsId: 'ws-1',
    });
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
      'normalized-ws',
      ENABLE_CMS_GAMES_CONFIG_ID
    );
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
  });

  it('updates ENABLE_CMS_GAMES through external project management access', async () => {
    const admin = createAdmin();
    mocks.requireWorkspaceExternalProjectAccess.mockResolvedValue({
      admin: admin.admin,
      normalizedWorkspaceId: 'normalized-ws',
      ok: true,
    });

    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await PUT(
      new Request(
        `http://localhost/api/v1/workspaces/ws-1/settings/${ENABLE_CMS_GAMES_CONFIG_ID}`,
        {
          body: JSON.stringify({ value: 'false' }),
          method: 'PUT',
        }
      ),
      {
        params: Promise.resolve({
          configId: ENABLE_CMS_GAMES_CONFIG_ID,
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ message: 'success' });
    expect(mocks.requireWorkspaceExternalProjectAccess).toHaveBeenCalledWith({
      mode: 'manage',
      request: expect.any(Request),
      wsId: 'ws-1',
    });
    expect(admin.from).toHaveBeenCalledWith('workspace_configs');
    expect(admin.upsert).toHaveBeenCalledWith({
      id: ENABLE_CMS_GAMES_CONFIG_ID,
      updated_at: expect.any(String),
      value: 'false',
      ws_id: 'normalized-ws',
    });
    expect(admin.eqWsId).toHaveBeenCalledWith('ws_id', 'normalized-ws');
    expect(admin.eqId).toHaveBeenCalledWith('id', ENABLE_CMS_GAMES_CONFIG_ID);
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
  });
});

describe('workspace settings route default wallet access', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('rejects default wallet values outside the workspace', async () => {
    const admin = createSettingsAdmin({
      walletResult: { data: null, error: null },
    });
    mockFinanceAccess(admin.admin);

    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await PUT(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/default_wallet_id',
        {
          body: JSON.stringify({
            value: '22222222-2222-4222-8222-222222222222',
          }),
          method: 'PUT',
        }
      ),
      {
        params: Promise.resolve({
          configId: 'default_wallet_id',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid default wallet',
    });
    expect(admin.privateFrom).toHaveBeenCalledWith('workspace_wallets');
    expect(admin.walletQuery.eq).toHaveBeenCalledWith(
      'id',
      '22222222-2222-4222-8222-222222222222'
    );
    expect(admin.walletQuery.eq).toHaveBeenCalledWith('ws_id', 'normalized-ws');
    expect(admin.upsert).not.toHaveBeenCalled();
  });

  it('saves default wallet values only after workspace ownership validation', async () => {
    const admin = createSettingsAdmin();
    mockFinanceAccess(admin.admin);

    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await PUT(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/default_wallet_id',
        {
          body: JSON.stringify({
            value: ' 11111111-1111-4111-8111-111111111111 ',
          }),
          method: 'PUT',
        }
      ),
      {
        params: Promise.resolve({
          configId: 'default_wallet_id',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(admin.upsert).toHaveBeenCalledWith({
      id: 'default_wallet_id',
      updated_at: expect.any(String),
      value: '11111111-1111-4111-8111-111111111111',
      ws_id: 'normalized-ws',
    });
  });
});

describe('settings of the Mobile versions page', () => {
  const pageIds = [
    ...Object.values(MOBILE_VERSION_POLICY_CONFIG_KEYS.ios),
    ...Object.values(MOBILE_VERSION_POLICY_CONFIG_KEYS.android),
    WEB_OTP_ENABLED_CONFIG_KEY,
  ];
  const save = async (configId: string) => {
    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');
    return PUT(
      new Request(`http://localhost/api/v1/workspaces/ws-1/settings/x`, {
        body: JSON.stringify({ value: 'true' }),
        method: 'PUT',
      }),
      { params: Promise.resolve({ configId, wsId: 'ws-1' }) }
    );
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('are all listed', () => {
    expect([...VERSION_PAGE_CONFIG_IDS].sort()).toEqual([...pageIds].sort());
  });

  it.each(pageIds)('are not saved here: %s', async (id) => {
    const admin = createSettingsAdmin();
    mockFinanceAccess(admin.admin);

    const response = await save(id);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Only the Mobile versions page in Admin can change this setting',
    });
    expect(admin.upsert).not.toHaveBeenCalled();
  });

  it('leave other settings alone', async () => {
    const admin = createSettingsAdmin();
    mockFinanceAccess(admin.admin);

    expect((await save('ALLOW_FUTURE_SESSIONS')).status).toBe(200);
    expect(admin.upsert).toHaveBeenCalledOnce();
  });
});

describe('workspace settings route guest self-join access', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.resolveWorkspaceRouteAccess.mockResolvedValue({
      ok: true,
      permissions: { wsId: 'normalized-ws' },
      user: { id: 'user-1' },
    });
    mocks.getWorkspaceConfig.mockResolvedValue('true');
  });

  it('reads guest self-join with the current satellite workspace session', async () => {
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const request = new Request(
      `http://localhost/api/v1/workspaces/ws-1/settings/${ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID}`
    );
    const response = await GET(request, {
      params: Promise.resolve({
        configId: ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID,
        wsId: 'ws-1',
      }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ value: 'true' });
    expect(mocks.resolveWorkspaceRouteAccess).toHaveBeenCalledWith(
      request,
      'ws-1'
    );
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
      'normalized-ws',
      ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID
    );
    expect(mocks.resolveFinanceRouteAuthContext).not.toHaveBeenCalled();
  });

  it('requires member management permission before updating guest self-join', async () => {
    const admin = createAdmin();
    mocks.createAdminClient.mockResolvedValue(admin.admin);
    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const request = new Request(
      `http://localhost/api/v1/workspaces/ws-1/settings/${ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID}`,
      { body: JSON.stringify({ value: 'false' }), method: 'PUT' }
    );
    const response = await PUT(request, {
      params: Promise.resolve({
        configId: ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID,
        wsId: 'ws-1',
      }),
    });

    expect(response.status).toBe(200);
    expect(mocks.resolveWorkspaceRouteAccess).toHaveBeenCalledWith(
      request,
      'ws-1',
      ['manage_workspace_members']
    );
    expect(admin.upsert).toHaveBeenCalledWith({
      id: ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID,
      updated_at: expect.any(String),
      value: 'false',
      ws_id: 'normalized-ws',
    });
    expect(mocks.resolveFinanceRouteAuthContext).not.toHaveBeenCalled();
  });

  it('rejects GET on non-allowlisted config ids when caller lacks manage_workspace_settings', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: (perm: string) =>
            perm === 'manage_workspace_settings',
        },
        sbAdmin: createAdmin().admin,
      },
      response: null,
    });
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/INTERNAL_ADMIN_CONFIG'
      ),
      {
        params: Promise.resolve({
          configId: 'INTERNAL_ADMIN_CONFIG',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(403);
    expect(mocks.getWorkspaceConfig).not.toHaveBeenCalled();
  });

  it('allows GET on non-allowlisted config ids when caller holds manage_workspace_settings', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: () => false,
        },
        sbAdmin: createAdmin().admin,
      },
      response: null,
    });
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/INTERNAL_ADMIN_CONFIG'
      ),
      {
        params: Promise.resolve({
          configId: 'INTERNAL_ADMIN_CONFIG',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ value: 'true' });
  });

  it.each(['DEFAULT_CURRENCY', 'INVOICE_GROUP_PENDING_INVOICES_BY_USER'])(
    'allows GET on allowlisted member-readable config %s without manage_workspace_settings',
    async (configId) => {
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'normalized-ws',
          permissions: {
            membershipType: 'MEMBER',
            withoutPermission: (perm: string) =>
              perm === 'manage_workspace_settings',
          },
          sbAdmin: createAdmin().admin,
        },
        response: null,
      });
      const { GET } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

      const response = await GET(
        new Request(
          `http://localhost/api/v1/workspaces/ws-1/settings/${configId}`
        ),
        {
          params: Promise.resolve({
            configId,
            wsId: 'ws-1',
          }),
        }
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ value: 'true' });
      expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
        'normalized-ws',
        configId
      );
    }
  );

  it('returns 404 when INVOICE_GROUP_PENDING_INVOICES_BY_USER is unset for an active member without manage_workspace_settings', async () => {
    mocks.getWorkspaceConfig.mockResolvedValueOnce(null);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: (perm: string) =>
            perm === 'manage_workspace_settings',
        },
        sbAdmin: createAdmin().admin,
      },
      response: null,
    });
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/INVOICE_GROUP_PENDING_INVOICES_BY_USER'
      ),
      {
        params: Promise.resolve({
          configId: 'INVOICE_GROUP_PENDING_INVOICES_BY_USER',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({});
  });

  it('still rejects PUT on INVOICE_GROUP_PENDING_INVOICES_BY_USER without manage_workspace_settings', async () => {
    const admin = createAdmin();
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: (perm: string) =>
            perm === 'manage_workspace_settings',
        },
        sbAdmin: admin.admin,
      },
      response: null,
    });
    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await PUT(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/INVOICE_GROUP_PENDING_INVOICES_BY_USER',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: 'true' }),
        }
      ),
      {
        params: Promise.resolve({
          configId: 'INVOICE_GROUP_PENDING_INVOICES_BY_USER',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(403);
    expect(admin.upsert).not.toHaveBeenCalled();
  });

  it.each(['DEFAULT_CURRENCY', 'INVOICE_GROUP_PENDING_INVOICES_BY_USER'])(
    'rejects GET on allowlisted config %s when caller is a guest',
    async (configId) => {
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'normalized-ws',
          permissions: {
            membershipType: 'GUEST',
            withoutPermission: () => false,
          },
          sbAdmin: createAdmin().admin,
        },
        response: null,
      });
      const { GET } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

      const response = await GET(
        new Request(
          `http://localhost/api/v1/workspaces/ws-1/settings/${configId}`
        ),
        {
          params: Promise.resolve({
            configId,
            wsId: 'ws-1',
          }),
        }
      );

      expect(response.status).toBe(403);
      expect(mocks.getWorkspaceConfig).not.toHaveBeenCalled();
    }
  );

  it.each([
    [{ data: { value: 'false' }, error: null }, 200, { value: 'false' }],
    [{ data: null, error: null }, 404, {}],
    [
      { data: null, error: { message: 'connection lost' } },
      503,
      { message: 'Invoice billing setting unavailable' },
    ],
  ])(
    'tells a failed read of the invoice billing setting from an unset one: %j',
    async (result, status, body) => {
      const configId = 'INVOICE_USE_ATTENDANCE_BASED_CALCULATION';
      const from = vi.fn(() => chain(result));
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'normalized-ws',
          permissions: {
            membershipType: 'MEMBER',
            withoutPermission: () => true,
          },
          sbAdmin: { from },
        },
        response: null,
      });
      const { GET } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

      const response = await GET(
        new Request(
          `http://localhost/api/v1/workspaces/ws-1/settings/${configId}`
        ),
        { params: Promise.resolve({ configId, wsId: 'ws-1' }) }
      );

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual(body);
      expect(from).toHaveBeenCalledWith('workspace_configs');
    }
  );

  it.each([
    ['INVOICE_USE_ATTENDANCE_BASED_CALCULATION', ['create_invoices'], 200],
    ['INVOICE_USE_ATTENDANCE_BASED_CALCULATION', [], 403],
    ['INVOICE_USE_ATTENDANCE_BASED_CALCULATION', ['view_invoices'], 403],
    ['INVOICE_BLOCKED_GROUP_IDS_FOR_CREATION', ['create_invoices'], 403],
    ['DEFAULT_CURRENCY', ['create_invoices'], 403],
    ['INTERNAL_ADMIN_CONFIG', ['create_invoices'], 403],
  ])(
    'lets a guest read only the invoice billing setting, with the right to create invoices: %s %j',
    async (configId, granted, status) => {
      const from = vi.fn(() =>
        chain({ data: { value: 'false' }, error: null })
      );
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'normalized-ws',
          permissions: {
            membershipType: 'GUEST',
            withoutPermission: (permission: string) =>
              !(granted as string[]).includes(permission),
          },
          sbAdmin: { from },
        },
        response: null,
      });
      const { GET } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

      const response = await GET(
        new Request(
          `http://localhost/api/v1/workspaces/ws-1/settings/${configId}`
        ),
        { params: Promise.resolve({ configId, wsId: 'ws-1' }) }
      );

      expect(response.status).toBe(status);
      if (status === 200) {
        await expect(response.json()).resolves.toEqual({ value: 'false' });
      } else {
        expect(from).not.toHaveBeenCalled();
        expect(mocks.getWorkspaceConfig).not.toHaveBeenCalled();
      }
    }
  );

  it('does not let a guest who may create invoices change the billing setting', async () => {
    const admin = createAdmin();
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'GUEST',
          withoutPermission: (permission: string) =>
            permission !== 'create_invoices',
        },
        sbAdmin: admin.admin,
      },
      response: null,
    });
    const { PUT } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');
    const configId = 'INVOICE_USE_ATTENDANCE_BASED_CALCULATION';

    const response = await PUT(
      new Request(
        `http://localhost/api/v1/workspaces/ws-1/settings/${configId}`,
        { method: 'PUT', body: JSON.stringify({ value: 'true' }) }
      ),
      { params: Promise.resolve({ configId, wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(403);
    expect(admin.upsert).not.toHaveBeenCalled();
  });
});
