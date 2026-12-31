import { VERSION_PAGE_CONFIG_IDS } from '@tuturuuu/internal-api/workspace-configs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_PROVIDER_LOGIN_ENABLED_CONFIG_KEY,
  MOBILE_VERSION_POLICY_CONFIG_KEYS,
  WEB_OTP_ENABLED_CONFIG_KEY,
} from '@/lib/mobile-version-policy';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
}));
// These settings never reach the rest; the route only loads them.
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
vi.mock('@/lib/workspace-helper', () => ({
  getWorkspaceConfig: vi.fn(),
}));
vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: vi.fn(),
}));

const pageIds = [
  ...Object.values(MOBILE_VERSION_POLICY_CONFIG_KEYS.ios),
  ...Object.values(MOBILE_VERSION_POLICY_CONFIG_KEYS.android),
  WEB_OTP_ENABLED_CONFIG_KEY,
  MOBILE_PROVIDER_LOGIN_ENABLED_CONFIG_KEY,
];

const upsert = vi.fn();

async function save(configId: string) {
  const { PUT } =
    await import('@/legacy-api-routes/v1/workspaces/[wsId]/settings/[configId]/route');
  return PUT(
    new Request('http://localhost/api/v1/workspaces/ws-1/settings/x', {
      body: JSON.stringify({ value: 'true' }),
      method: 'PUT',
    }),
    { params: Promise.resolve({ configId, wsId: 'ws-1' }) }
  );
}

describe('settings of the Mobile versions page', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    const eqId = vi.fn(async () => ({ error: null }));
    upsert.mockReturnValue({ eq: vi.fn(() => ({ eq: eqId })) });
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized-ws',
        permissions: { withoutPermission: () => false },
        sbAdmin: { from: vi.fn(() => ({ upsert })) },
      },
      response: null,
    });
  });

  it('are all listed', () => {
    expect([...VERSION_PAGE_CONFIG_IDS].sort()).toEqual([...pageIds].sort());
  });

  it.each(pageIds)('are not saved here: %s', async (id) => {
    const response = await save(id);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Only the Mobile versions page in Admin can change this setting',
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('leave other settings alone', async () => {
    expect((await save('ALLOW_FUTURE_SESSIONS')).status).toBe(200);
    expect(upsert).toHaveBeenCalledOnce();
  });
});
