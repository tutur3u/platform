import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  resolveWorkspaceIdForPrincipal: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('./workspace-helper', () => ({
  resolveWorkspaceIdForPrincipal: mocks.resolveWorkspaceIdForPrincipal,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));

import {
  getOutsiderWorkspaceId,
  getUserGroupRoles,
  getWorkspaceUserLinkForUser,
} from './workspace-user-link';

describe('getWorkspaceUserLinkForUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses an injected authorization client for satellite actors', async () => {
    const link = {
      created_at: '2026-07-13T00:00:00.000Z',
      platform_user_id: 'platform-user-1',
      virtual_user_id: 'virtual-user-1',
      ws_id: 'workspace-1',
    };
    const maybeSingle = vi.fn().mockResolvedValue({ data: link, error: null });
    const limit = vi.fn(() => ({ maybeSingle }));
    const secondEq = vi.fn(() => ({ limit }));
    const firstEq = vi.fn(() => ({ eq: secondEq }));
    const select = vi.fn(() => ({ eq: firstEq }));
    const authorizationClient = {
      from: vi.fn(() => ({ select })),
    } as unknown as TypedSupabaseClient;

    await expect(
      getWorkspaceUserLinkForUser('workspace-1', 'platform-user-1', {
        authorizationClient,
      })
    ).resolves.toEqual(link);

    expect(authorizationClient.from).toHaveBeenCalledWith(
      'workspace_user_linked_users'
    );
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('returns a link created by a concurrent repair even when its own RPC errors', async () => {
    const repairedLink = {
      created_at: '2026-08-14T00:00:00.000Z',
      platform_user_id: 'platform-user-1',
      virtual_user_id: 'virtual-user-1',
      ws_id: 'workspace-1',
    };
    const initialMaybeSingle = vi
      .fn()
      .mockResolvedValue({ data: null, error: null });
    const repairedMaybeSingle = vi
      .fn()
      .mockResolvedValue({ data: repairedLink, error: null });
    const createLookupClient = (maybeSingle: ReturnType<typeof vi.fn>) => ({
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              limit: vi.fn(() => ({ maybeSingle })),
            })),
          })),
        })),
      })),
    });
    const authorizationClient = createLookupClient(initialMaybeSingle);
    const adminClient = {
      ...createLookupClient(repairedMaybeSingle),
      rpc: vi.fn().mockResolvedValue({
        error: new Error('duplicate repair already completed'),
      }),
    };
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      membershipType: 'MEMBER',
      ok: true,
    });
    mocks.createAdminClient.mockResolvedValue(adminClient);

    await expect(
      getWorkspaceUserLinkForUser('workspace-1', 'platform-user-1', {
        authorizationClient:
          authorizationClient as unknown as TypedSupabaseClient,
      })
    ).resolves.toEqual(repairedLink);

    expect(adminClient.rpc).toHaveBeenCalledWith('ensure_workspace_user_link', {
      target_user_id: 'platform-user-1',
      target_ws_id: 'workspace-1',
    });
    expect(repairedMaybeSingle).toHaveBeenCalledOnce();
  });
});

describe('getUserGroupRoles', () => {
  const answer = (data: unknown, error: unknown = null) => {
    const filters: unknown[] = [];
    const query = {
      eq: (...filter: unknown[]) => {
        filters.push(filter);
        return filters.length < 2 ? query : Promise.resolve({ data, error });
      },
      select: () => query,
    };
    mocks.createAdminClient.mockResolvedValue({ from: () => query });
    return filters;
  };

  it('lists each class with its role in a stable order', async () => {
    const filters = answer([
      {
        workspace_users: {
          workspace_user_groups_users: [
            { group_id: 'two', role: 'TEACHER' },
            { group_id: 'one', role: null },
          ],
        },
      },
      { workspace_users: null },
    ]);
    await expect(getUserGroupRoles('workspace-1', 'person')).resolves.toEqual([
      'one:',
      'two:TEACHER',
    ]);
    expect(filters).toEqual([
      ['platform_user_id', 'person'],
      ['ws_id', 'workspace-1'],
    ]);
  });

  it('tells no classes from a failed lookup', async () => {
    answer([]);
    await expect(getUserGroupRoles('workspace-1', 'person')).resolves.toEqual(
      []
    );
    answer(null, new Error('Database unavailable'));
    await expect(getUserGroupRoles('workspace-1', 'person')).rejects.toThrow(
      'Database unavailable'
    );
  });
});

describe('getOutsiderWorkspaceId', () => {
  const missing = { error: 'membership_missing', ok: false };
  const found = { data: { creator_id: 'owner' }, error: null };
  const answer = (membership: unknown, workspace: unknown) => {
    const query = {
      eq: () => query,
      select: () => query,
      single: async () => workspace,
    };
    mocks.createAdminClient.mockResolvedValue({ from: () => query });
    mocks.resolveWorkspaceIdForPrincipal.mockResolvedValue('workspace-1');
    mocks.verifyWorkspaceMembershipType.mockResolvedValue(membership);
  };

  it('gives the id for a person outside the workspace', async () => {
    answer(missing, found);
    await expect(getOutsiderWorkspaceId('alpha', 'person')).resolves.toBe(
      'workspace-1'
    );
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenLastCalledWith(
      expect.objectContaining({
        requiredType: 'ANY',
        userId: 'person',
        wsId: 'workspace-1',
      })
    );
  });

  it.each([
    ['a member', { membershipType: 'MEMBER', ok: true }, found],
    ['a guest', { membershipType: 'GUEST', ok: true }, found],
    [
      'a failed membership lookup',
      { error: 'membership_lookup_failed', ok: false },
      found,
    ],
    ['the creator', missing, { data: { creator_id: 'person' }, error: null }],
    ['an unknown workspace', missing, { data: null, error: null }],
    [
      'a failed workspace lookup',
      missing,
      { data: null, error: new Error('Database unavailable') },
    ],
  ])('gives nothing for %s', async (_name, membership, workspace) => {
    answer(membership, workspace);
    await expect(getOutsiderWorkspaceId('alpha', 'person')).resolves.toBeNull();
  });

  it('passes on a failed address lookup', async () => {
    answer(missing, found);
    mocks.resolveWorkspaceIdForPrincipal.mockRejectedValue(
      new Error('Database unavailable')
    );
    await expect(getOutsiderWorkspaceId('alpha', 'person')).rejects.toThrow(
      'Database unavailable'
    );
  });
});
