import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceTierFixture,
  tierCases,
  tierFixtureTime,
} from './workspace-tier-fixture';

const { mockCreateAdminClient, mockCreateClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockCreateClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
  createClient: mockCreateClient,
}));

import {
  getWorkspaceTier,
  getWorkspaceTierByCreator,
} from '../workspace-helper';
import { getWorkspaceTierMap } from '../workspace-tier';

const workspaceId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';

describe('getWorkspaceTier', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(tierCases)(
    'returns the SQL resolver tier for %s',
    async (_case, tier) => {
      const rpc = vi.fn().mockResolvedValue({ data: tier, error: null });
      mockCreateAdminClient.mockResolvedValue({ rpc });

      await expect(
        getWorkspaceTier(workspaceId, { useAdmin: true })
      ).resolves.toBe(tier);
      expect(rpc).toHaveBeenCalledExactlyOnceWith('_resolve_workspace_tier', {
        p_ws_id: workspaceId,
      });
      expect(mockCreateClient).not.toHaveBeenCalled();
    }
  );

  it.each([
    workspaceId.toUpperCase(),
    'a0eebc99-9C0B-4ef8-BB6D-6bb9bd380a11',
    ` ${workspaceId} `,
  ])('canonicalizes workspace ID %s', async (input) => {
    const rpc = vi.fn().mockResolvedValue({ data: 'PRO', error: null });
    mockCreateAdminClient.mockResolvedValue({ rpc });

    await expect(getWorkspaceTier(input, { useAdmin: true })).resolves.toBe(
      'PRO'
    );
    expect(rpc).toHaveBeenCalledWith('_resolve_workspace_tier', {
      p_ws_id: workspaceId,
    });
  });

  it('reads through a caller-supplied admin client without creating one', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'PRO', error: null });

    await expect(
      getWorkspaceTier(workspaceId, {
        useAdmin: true,
        adminClient: { rpc } as unknown as TypedSupabaseClient,
      })
    ).resolves.toBe('PRO');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('_resolve_workspace_tier', {
      p_ws_id: workspaceId,
    });
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('returns FREE for non-UUID identifiers without querying', async () => {
    await expect(
      getWorkspaceTier('workspace-slug', { useAdmin: true })
    ).resolves.toBe('FREE');
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'requires membership before the privileged lookup (%s)',
    async (isMember) => {
      const membershipQuery = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: isMember ? { ws_id: workspaceId } : null,
          error: null,
        }),
      };
      const from = vi.fn(() => membershipQuery);
      mockCreateClient.mockResolvedValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: { id: 'viewer' } } }),
        },
        from,
      });
      const rpc = vi.fn().mockResolvedValue({ data: 'PRO', error: null });
      mockCreateAdminClient.mockResolvedValue({ rpc });

      await expect(getWorkspaceTier(workspaceId)).resolves.toBe(
        isMember ? 'PRO' : 'FREE'
      );
      expect(from).toHaveBeenCalledWith('workspace_members');
      expect(membershipQuery.eq).toHaveBeenCalledWith('ws_id', workspaceId);
      expect(membershipQuery.eq).toHaveBeenCalledWith('user_id', 'viewer');
      expect(rpc).toHaveBeenCalledTimes(isMember ? 1 : 0);
      expect(mockCreateAdminClient).toHaveBeenCalledTimes(isMember ? 1 : 0);
    }
  );
});

describe('getWorkspaceTierByCreator', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scopes creator lookups to the authenticated member in admin mode', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    mockCreateClient.mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: { id: 'viewer' } } }),
      },
    });
    const rpc = vi.fn();
    mockCreateAdminClient.mockResolvedValue({ from: vi.fn(() => query), rpc });

    await expect(
      getWorkspaceTierByCreator('other-user', { useAdmin: true })
    ).resolves.toBe('FREE');
    expect(query.select).toHaveBeenCalledWith(
      'id, workspace_members!inner(user_id)'
    );
    expect(query.eq).toHaveBeenCalledWith(
      'workspace_members.user_id',
      'viewer'
    );
    expect(query.eq).toHaveBeenCalledWith('creator_id', 'other-user');
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('getWorkspaceTierMap', () => {
  afterEach(() => vi.useRealTimers());

  it('uses the latest paid product and the highest unexpired, unrevoked grant', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(tierFixtureTime);
    const { client, requests } = createWorkspaceTierFixture();
    const ids = tierCases.map(([id]) => id);

    const tiers = await getWorkspaceTierMap(
      client as unknown as TypedSupabaseClient,
      [...ids, ids[0]!]
    );

    expect([...tiers]).toEqual(tierCases);
    expect(tiers.has('guest-ws')).toBe(false);
    expect(requests).toHaveLength(3);
    expect(requests[0]?.searchParams.get('order')).toBe(
      'created_at.desc,id.asc'
    );
    expect(requests[1]?.searchParams.get('expires_at')).toBe(
      `gt.${tierFixtureTime.toISOString()}`
    );
    expect(requests[1]?.searchParams.get('revoked_at')).toBe('is.null');
  });
});
