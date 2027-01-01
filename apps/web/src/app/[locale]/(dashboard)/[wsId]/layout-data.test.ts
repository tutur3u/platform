import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  isPolarWorkspaceSetupEnabled: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('@/lib/polar-config', () => ({
  isPolarWorkspaceSetupEnabled: mocks.isPolarWorkspaceSetupEnabled,
}));

import { getDashboardLayoutData } from './layout-data';

const workspaceId = '11111111-1111-4111-8111-111111111111';

function query(result: unknown) {
  return {
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: result, error: null }),
    order: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: result, error: null }),
  };
}

function mockWorkspace(memberId: string, productId: string | null) {
  const workspaceQuery = query({
    id: workspaceId,
    workspace_members: [{ user_id: memberId }],
  });
  const subscriptionQuery = query(productId ? { product_id: productId } : null);
  const admin = {
    from: vi.fn((table: string) =>
      table === 'workspaces' ? workspaceQuery : subscriptionQuery
    ),
    rpc: vi.fn().mockResolvedValue({ data: 'PRO', error: null }),
  };
  mocks.createAdminClient.mockResolvedValue(admin);
  return { admin, subscriptionQuery };
}

describe('dashboard workspace tier', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'viewer' } },
        }),
      },
      from: vi.fn(() => query({ id: 'viewer' })),
    });
    mocks.isPolarWorkspaceSetupEnabled.mockReturnValue(true);
  });

  it.each([null, 'free-product'])(
    'keeps the PRO review tier with provider subscription %s',
    async (productId) => {
      const { admin, subscriptionQuery } = mockWorkspace('viewer', productId);

      const { workspace } = await getDashboardLayoutData(workspaceId);

      expect(workspace).toMatchObject({
        joined: true,
        needsSubscriptionSetup: productId === null,
        tier: 'PRO',
      });
      expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
        '_resolve_workspace_tier',
        { p_ws_id: workspaceId }
      );
      expect(subscriptionQuery.eq).toHaveBeenCalledWith('ws_id', workspaceId);
      // A paid plan that is in trial or whose payment is retried still runs, so the page does
      // not offer to set up a free one.
      expect(subscriptionQuery.in).toHaveBeenCalledWith('status', [
        'active',
        'trialing',
        'past_due',
      ]);
    }
  );

  it('withholds tier and billing setup for a nonmember', async () => {
    const { admin } = mockWorkspace('other-user', null);

    const { workspace } = await getDashboardLayoutData(workspaceId);

    expect(workspace).toMatchObject({
      joined: false,
      needsSubscriptionSetup: false,
      tier: null,
    });
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalledWith('workspace_subscriptions');
  });
});
