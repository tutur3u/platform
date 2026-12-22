import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  getWorkspaceConfig: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
}));
vi.mock('@/lib/workspace-helper', () => ({
  getWorkspaceConfig: mocks.getWorkspaceConfig,
}));
// The setting never reaches these; the route only loads them.
vi.mock('@/lib/external-projects/access', () => ({
  requireWorkspaceExternalProjectAccess: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: { error: vi.fn() },
}));
vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: vi.fn(),
}));

function chain(result: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq']) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = vi.fn(async () => result);
  return query;
}

describe('workspace settings route Invoices setting', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    // What the shared reader returns for a missing row and for a failed read.
    mocks.getWorkspaceConfig.mockResolvedValue(null);
  });

  it.each([
    ['on', { data: { value: 'true' }, error: null }, 200],
    ['never saved', { data: null, error: null }, 404],
    ['not readable', { data: null, error: { message: 'SECRET' } }, 503],
  ])('answers for a setting that is %s', async (_case, read, status) => {
    const query = chain(read);
    const from = vi.fn(() => query);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: () => false,
        },
        sbAdmin: { from },
      },
      response: null,
    });
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/ENABLE_FINANCE_INVOICES'
      ),
      {
        params: Promise.resolve({
          configId: 'ENABLE_FINANCE_INVOICES',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(status);
    const body = await response.text();
    expect(body).not.toContain('SECRET');
    if (status === 200) expect(JSON.parse(body)).toEqual({ value: 'true' });
    expect(from).toHaveBeenCalledWith('workspace_configs');
    expect(query.eq).toHaveBeenCalledWith('ws_id', 'normalized-ws');
  });

  it('refuses to read it without manage_workspace_settings', async () => {
    const from = vi.fn();
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: {
          membershipType: 'MEMBER',
          withoutPermission: (permission: string) =>
            permission === 'manage_workspace_settings',
        },
        sbAdmin: { from },
      },
      response: null,
    });
    const { GET } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');

    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/settings/ENABLE_FINANCE_INVOICES'
      ),
      {
        params: Promise.resolve({
          configId: 'ENABLE_FINANCE_INVOICES',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });
});
