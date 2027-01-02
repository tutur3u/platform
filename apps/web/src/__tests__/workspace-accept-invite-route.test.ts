import type { SeatAssignmentResult } from '@tuturuuu/payment-core/polar-seat-helper';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const NORMALIZED_WS_ID = '11111111-1111-4111-8111-111111111111';
const POSTGRES_FIXTURE_WS_ID = '00000000-0000-0000-0000-000000000003';
const mocks = vi.hoisted(() => {
  const assignSeatToMember = vi.fn<() => Promise<SeatAssignmentResult>>(() =>
    Promise.resolve({ required: false })
  );
  const enforceSeatLimit = vi.fn(() => Promise.resolve({ allowed: true }));
  const hasPendingInvitationSeatCompensation = vi.fn();
  const revokeInvitationSeatOrRecord = vi.fn();
  const normalizeWorkspaceId = vi.fn(
    async () => '11111111-1111-4111-8111-111111111111'
  );
  const authGetUser = vi.fn();
  const adminGetUserById = vi.fn();
  const sessionInviteMaybeSingle = vi.fn();
  const sessionEmailInviteIn = vi.fn();
  const adminWorkspaceSingle = vi.fn();
  const adminInviteMaybeSingle = vi.fn();
  const adminEmailInviteIn = vi.fn();
  const adminLinkedUsersUpsert = vi.fn();
  const adminInviteDeleteEq = vi.fn();
  const adminEmailInviteDeleteIn = vi.fn();
  const finalizeWorkspaceInvitationNotifications = vi.fn();
  const finalizeMembershipRpc = vi.fn();
  const pendingInvitationRolesRpc = vi.fn();
  const sessionSupabase = {
    auth: {
      getUser: authGetUser,
    },
    from: vi.fn((table: string) => {
      if (table === 'workspace_invites') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: sessionInviteMaybeSingle,
              })),
            })),
          })),
        };
      }
      if (table === 'workspace_email_invites') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: sessionEmailInviteIn,
            })),
          })),
        };
      }
      throw new Error(`Unexpected session table: ${table}`);
    }),
  };
  const adminSupabase = {
    auth: {
      admin: {
        getUserById: adminGetUserById,
      },
    },
    from: vi.fn((table: string) => {
      if (table === 'workspaces') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: adminWorkspaceSingle,
            })),
          })),
        };
      }
      if (table === 'workspace_user_linked_users') {
        return {
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn().mockResolvedValue({ error: null }),
              })),
            })),
          })),
          upsert: adminLinkedUsersUpsert,
        };
      }
      if (table === 'workspace_invites') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: adminInviteMaybeSingle,
              })),
            })),
          })),
          delete: vi.fn(() => ({
            eq: adminInviteDeleteEq,
          })),
        };
      }
      if (table === 'workspace_email_invites') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: adminEmailInviteIn,
            })),
          })),
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: adminEmailInviteDeleteIn,
            })),
          })),
        };
      }
      throw new Error(`Unexpected admin table: ${table}`);
    }),
    schema: vi.fn(() => ({
      rpc: (functionName: string, args: unknown) =>
        functionName === 'get_workspace_invitation_role_ids'
          ? pendingInvitationRolesRpc(functionName, args)
          : finalizeMembershipRpc(functionName, args),
    })),
  };
  return {
    assignSeatToMember,
    adminEmailInviteDeleteIn,
    adminEmailInviteIn,
    adminGetUserById,
    adminInviteDeleteEq,
    adminInviteMaybeSingle,
    adminLinkedUsersUpsert,
    adminSupabase,
    adminWorkspaceSingle,
    authGetUser,
    enforceSeatLimit,
    normalizeWorkspaceId,
    hasPendingInvitationSeatCompensation,
    revokeInvitationSeatOrRecord,
    sessionEmailInviteIn,
    sessionInviteMaybeSingle,
    sessionSupabase,
    finalizeWorkspaceInvitationNotifications,
    finalizeMembershipRpc,
    pendingInvitationRolesRpc,
  };
});
vi.mock('@/lib/workspace-invitation-notifications', () => ({
  finalizeWorkspaceInvitationNotifications:
    mocks.finalizeWorkspaceInvitationNotifications,
}));
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    after: (callback: () => unknown) => {
      void callback();
    },
  };
});
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value.trim()
    ),
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  resolveGuestSelfJoinCandidate: vi.fn(() =>
    Promise.resolve({
      allowGuestSelfJoin: false,
      candidateEmails: ['auth@example.com', 'private@example.com'],
      guestSelfJoinEnabled: false,
      matchedEmailSource: null,
      reason: null,
      virtualUserId: null,
    })
  ),
  verifyWorkspaceMembershipType: vi.fn(() =>
    Promise.resolve({ ok: false, error: 'membership_missing' })
  ),
}));
vi.mock('@tuturuuu/payment-core/seat-limits', () => ({
  enforceSeatLimit: mocks.enforceSeatLimit,
}));
vi.mock('@tuturuuu/payment-core/polar-seat-helper', () => ({
  assignSeatToMember: mocks.assignSeatToMember,
}));
vi.mock('@/lib/workspace-invitations/seat-compensation', () => ({
  hasPendingInvitationSeatCompensation:
    mocks.hasPendingInvitationSeatCompensation,
  revokeInvitationSeatOrRecord: mocks.revokeInvitationSeatOrRecord,
}));
describe('POST /api/workspaces/[wsId]/accept-invite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authGetUser.mockResolvedValue({
      data: { user: { id: 'user-1', email: 'auth@example.com' } },
      error: null,
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(
      '11111111-1111-4111-8111-111111111111'
    );
    mocks.adminWorkspaceSingle.mockResolvedValue({
      data: { personal: false },
      error: null,
    });
    mocks.adminGetUserById.mockResolvedValue({
      data: {
        user: {
          email: 'Auth@Example.com',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          id: 'user-1',
        },
      },
      error: null,
    });
    mocks.sessionInviteMaybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });
    mocks.sessionEmailInviteIn.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.adminInviteMaybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });
    mocks.adminEmailInviteIn.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.adminLinkedUsersUpsert.mockResolvedValue({ error: null });
    mocks.adminInviteDeleteEq.mockImplementation(() => ({
      eq: vi.fn().mockResolvedValue({ error: null }),
    }));
    mocks.adminEmailInviteDeleteIn.mockResolvedValue({ error: null });
    mocks.finalizeWorkspaceInvitationNotifications.mockResolvedValue(undefined);
    mocks.finalizeMembershipRpc.mockResolvedValue({ data: true, error: null });
    mocks.pendingInvitationRolesRpc.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.hasPendingInvitationSeatCompensation.mockResolvedValue(false);
    mocks.revokeInvitationSeatOrRecord.mockResolvedValue(true);
    mocks.enforceSeatLimit.mockResolvedValue({ allowed: true });
    mocks.assignSeatToMember.mockResolvedValue({
      required: false,
    });
  });
  it.each(['MEMBER', 'GUEST'] as const)(
    'accepts a replay for an existing %s without grants or seat writes',
    async (membershipType) => {
      const { verifyWorkspaceMembershipType, resolveGuestSelfJoinCandidate } =
        await import('@tuturuuu/utils/workspace-helper');
      vi.mocked(verifyWorkspaceMembershipType).mockResolvedValueOnce({
        ok: true,
        membershipType,
      });
      const { POST } =
        await import('@/app/api/workspaces/[wsId]/accept-invite/route');
      const response = await POST(new NextRequest('http://localhost/test'), {
        params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
      });
      expect(response.status).toBe(200);
      expect(verifyWorkspaceMembershipType).toHaveBeenCalledWith({
        requiredType: 'ANY',
        wsId: NORMALIZED_WS_ID,
        userId: 'user-1',
        supabase: mocks.adminSupabase,
      });
      expect(resolveGuestSelfJoinCandidate).not.toHaveBeenCalled();
      expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
      expect(mocks.pendingInvitationRolesRpc).not.toHaveBeenCalled();
      expect(mocks.enforceSeatLimit).not.toHaveBeenCalled();
      expect(mocks.assignSeatToMember).not.toHaveBeenCalled();
      expect(mocks.adminLinkedUsersUpsert).not.toHaveBeenCalled();
      expect(mocks.adminInviteDeleteEq).not.toHaveBeenCalled();
      expect(mocks.adminEmailInviteDeleteIn).not.toHaveBeenCalled();
      expect(
        mocks.finalizeWorkspaceInvitationNotifications
      ).toHaveBeenCalledWith({
        action: 'accepted',
        candidateEmails: ['auth@example.com'],
        sbAdmin: mocks.adminSupabase,
        userId: 'user-1',
        workspaceId: NORMALIZED_WS_ID,
      });
    }
  );
  it('fails closed when replay membership verification fails', async () => {
    const { verifyWorkspaceMembershipType, resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(verifyWorkspaceMembershipType).mockResolvedValueOnce({
      ok: false,
      error: 'membership_lookup_failed',
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(500);
    expect(resolveGuestSelfJoinCandidate).not.toHaveBeenCalled();
    expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
    expect(mocks.assignSeatToMember).not.toHaveBeenCalled();
    expect(
      mocks.finalizeWorkspaceInvitationNotifications
    ).not.toHaveBeenCalled();
  });
  it('rejects personal workspace acceptance even for an existing member', async () => {
    mocks.adminWorkspaceSingle.mockResolvedValueOnce({
      data: { personal: true },
      error: null,
    });
    const { verifyWorkspaceMembershipType } =
      await import('@tuturuuu/utils/workspace-helper');
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(403);
    expect(verifyWorkspaceMembershipType).not.toHaveBeenCalled();
    expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
    expect(mocks.assignSeatToMember).not.toHaveBeenCalled();
  });
  it('returns 404 when no invite and guest self-join disabled', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(resolveGuestSelfJoinCandidate).mockResolvedValue({
      allowGuestSelfJoin: false,
      candidateEmails: ['auth@example.com', 'private@example.com'],
      guestSelfJoinEnabled: false,
      matchedEmailSource: null,
      reason: null,
      virtualUserId: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'NO_PENDING_INVITE_FOUND',
    });
    expect(resolveGuestSelfJoinCandidate).toHaveBeenCalled();
  }, 20000);
  it('returns 404 for unresolved non-UUID workspace id after auth check', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    mocks.normalizeWorkspaceId.mockResolvedValueOnce('triple-sss');
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'triple-sss' }),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'WORKSPACE_NOT_FOUND',
    });
    expect(mocks.authGetUser).toHaveBeenCalled();
    expect(resolveGuestSelfJoinCandidate).not.toHaveBeenCalled();
  });
  it('requires consent for an email-matched guest profile', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(resolveGuestSelfJoinCandidate).mockResolvedValueOnce({
      allowGuestSelfJoin: true,
      candidateEmails: ['auth@example.com', 'private@example.com'],
      guestSelfJoinEnabled: true,
      matchedEmailSource: 'auth',
      reason: 'eligible',
      virtualUserId: 'virtual-user-1',
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      errorCode: 'confirmation_required',
    });
    expect(resolveGuestSelfJoinCandidate).toHaveBeenCalled();
    expect(mocks.adminLinkedUsersUpsert).not.toHaveBeenCalled();
    expect(
      mocks.finalizeWorkspaceInvitationNotifications
    ).not.toHaveBeenCalled();
  });
  it('blocks seat assignment while compensation is pending', async () => {
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          type: 'MEMBER',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    mocks.hasPendingInvitationSeatCompensation.mockResolvedValueOnce(true);
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(503);
    expect(mocks.assignSeatToMember).not.toHaveBeenCalled();
  });
  it('returns guest-match reason code when RPC says not eligible', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(resolveGuestSelfJoinCandidate).mockResolvedValueOnce({
      allowGuestSelfJoin: false,
      candidateEmails: ['auth@example.com', 'private@example.com'],
      guestSelfJoinEnabled: true,
      matchedEmailSource: null,
      reason: 'no_matching_workspace_user',
      virtualUserId: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'NO_MATCHING_WORKSPACE_USER',
    });
    expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
  });
  it('returns linked-user reason code when RPC says candidate is linked elsewhere', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(resolveGuestSelfJoinCandidate).mockResolvedValueOnce({
      allowGuestSelfJoin: false,
      candidateEmails: ['auth@example.com', 'private@example.com'],
      guestSelfJoinEnabled: true,
      matchedEmailSource: null,
      reason: 'workspace_user_linked_to_other_platform_user',
      virtualUserId: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'WORKSPACE_USER_LINKED_TO_OTHER_PLATFORM_USER',
    });
    expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
  });
  it('accepts pending email invites through the server-owned lookup path', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    mocks.sessionEmailInviteIn.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied for table workspace_email_invites' },
    });
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          type: 'GUEST',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(resolveGuestSelfJoinCandidate).not.toHaveBeenCalled();
    expect(mocks.sessionEmailInviteIn).not.toHaveBeenCalled();
    expect(mocks.finalizeMembershipRpc).toHaveBeenCalledWith(
      'finalize_workspace_invitation_membership_v2',
      expect.objectContaining({ p_member_type: 'GUEST' })
    );
    expect(mocks.adminEmailInviteIn).toHaveBeenCalledWith('email', [
      'auth@example.com',
    ]);
    expect(mocks.adminEmailInviteDeleteIn).toHaveBeenCalledWith('email', [
      'auth@example.com',
    ]);
  });
  it('keeps a successful acceptance when notification finalization fails', async () => {
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          type: 'MEMBER',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    mocks.finalizeWorkspaceInvitationNotifications.mockRejectedValueOnce(
      new Error('notification write failed')
    );
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      message: 'success',
    });
  });
  it('finalizes stale invitations for an existing member', async () => {
    const { verifyWorkspaceMembershipType } =
      await import('@tuturuuu/utils/workspace-helper');
    vi.mocked(verifyWorkspaceMembershipType).mockResolvedValueOnce({
      membershipType: 'MEMBER',
      ok: true,
    });
    mocks.adminInviteMaybeSingle.mockResolvedValueOnce({
      data: { type: 'MEMBER', ws_id: NORMALIZED_WS_ID },
      error: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.finalizeMembershipRpc).toHaveBeenCalledWith(
      'finalize_workspace_invitation_membership_v2',
      expect.objectContaining({
        p_member_type: 'MEMBER',
        p_ws_id: NORMALIZED_WS_ID,
        p_user_id: 'user-1',
      })
    );
    expect(mocks.assignSeatToMember).not.toHaveBeenCalled();
    expect(mocks.finalizeWorkspaceInvitationNotifications).toHaveBeenCalled();
  });
  it('finalizes invitations after a duplicate member insert', async () => {
    mocks.adminInviteMaybeSingle.mockResolvedValueOnce({
      data: { type: 'MEMBER', ws_id: NORMALIZED_WS_ID },
      error: null,
    });
    mocks.finalizeMembershipRpc.mockResolvedValueOnce({
      data: false,
      error: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.finalizeWorkspaceInvitationNotifications).toHaveBeenCalled();
    expect(mocks.assignSeatToMember).toHaveBeenCalled();
  });
  it('keeps a roleless direct invite authoritative over an email invite role', async () => {
    mocks.adminInviteMaybeSingle.mockResolvedValueOnce({
      data: {
        role_id: null,
        type: 'GUEST',
        ws_id: NORMALIZED_WS_ID,
      },
      error: null,
    });
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          role_id: 'role-admin',
          type: 'MEMBER',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: NORMALIZED_WS_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.finalizeMembershipRpc).toHaveBeenCalledWith(
      'finalize_workspace_invitation_membership_v2',
      expect.objectContaining({ p_member_type: 'GUEST', p_role_ids: [] })
    );
  });
  it('rolls membership back when the invited workspace role is invalid', async () => {
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          role_id: 'deleted-role',
          type: 'MEMBER',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    mocks.finalizeMembershipRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'The invited workspace role is no longer available' },
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'INVITE_ROLE_ASSIGNMENT_FAILED',
    });
    expect(mocks.adminEmailInviteDeleteIn).not.toHaveBeenCalled();
  });
  it('accepts fixture-style Postgres UUID invite paths without workspace normalization', async () => {
    const { resolveGuestSelfJoinCandidate } =
      await import('@tuturuuu/utils/workspace-helper');
    mocks.adminInviteMaybeSingle.mockResolvedValueOnce({
      data: {
        type: 'MEMBER',
        ws_id: POSTGRES_FIXTURE_WS_ID,
      },
      error: null,
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: POSTGRES_FIXTURE_WS_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(resolveGuestSelfJoinCandidate).not.toHaveBeenCalled();
    expect(mocks.finalizeMembershipRpc).toHaveBeenCalledWith(
      'finalize_workspace_invitation_membership_v2',
      expect.objectContaining({ p_ws_id: POSTGRES_FIXTURE_WS_ID })
    );
  });
  it.each(['MEMBER', 'GUEST'])(
    'asks for a place for the invited type %s',
    async (type) => {
      mocks.adminEmailInviteIn.mockResolvedValueOnce({
        data: [{ email: 'auth@example.com', type, ws_id: NORMALIZED_WS_ID }],
        error: null,
      });
      mocks.enforceSeatLimit.mockResolvedValueOnce({
        allowed: false,
        freePlaces: { maxMembers: 50, pending: 0, used: 50 },
        message: 'This workspace is full.',
      } as never);
      const { POST } =
        await import('@/app/api/workspaces/[wsId]/accept-invite/route');
      const response = await POST(new NextRequest('http://localhost/test'), {
        params: Promise.resolve({ wsId: 'ws-1' }),
      });
      expect(mocks.enforceSeatLimit).toHaveBeenCalledWith(
        expect.anything(),
        NORMALIZED_WS_ID,
        type
      );
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({
        code: 'FREE_MEMBER_LIMIT_REACHED',
        error: 'FREE_MEMBER_LIMIT_REACHED',
        errorCode: 'FREE_MEMBER_LIMIT_REACHED',
        message: 'This workspace is full.',
      });
      expect(mocks.finalizeMembershipRpc).not.toHaveBeenCalled();
    }
  );
  it('says the workspace is full when the last place went to somebody else', async () => {
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        { email: 'auth@example.com', type: 'MEMBER', ws_id: NORMALIZED_WS_ID },
      ],
      error: null,
    });
    mocks.finalizeMembershipRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'FREE_MEMBER_LIMIT_REACHED' },
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'FREE_MEMBER_LIMIT_REACHED',
    });
  });
  it('returns a stable error payload when member insertion fails without a message', async () => {
    mocks.adminEmailInviteIn.mockResolvedValueOnce({
      data: [
        {
          email: 'auth@example.com',
          type: 'MEMBER',
          ws_id: NORMALIZED_WS_ID,
        },
      ],
      error: null,
    });
    mocks.finalizeMembershipRpc.mockResolvedValueOnce({
      data: null,
      error: {},
    });
    const { POST } =
      await import('@/app/api/workspaces/[wsId]/accept-invite/route');
    const response = await POST(new NextRequest('http://localhost/test'), {
      params: Promise.resolve({ wsId: 'ws-1' }),
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'INVITE_ROLE_ASSIGNMENT_FAILED',
    });
  });
});
