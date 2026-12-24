import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getExistingStates: vi.fn(),
  getPermissions: vi.fn(),
  hasPost: vi.fn(),
  recordChanges: vi.fn(),
  resolveActor: vi.fn(),
  resolveWorkspaceId: vi.fn(),
  upsert: vi.fn(),
}));

const resets = vi.hoisted(() => ({ check: vi.fn(), post: vi.fn() }));
vi.mock('../../../../lib/post-approval-reset', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withCheckApprovalReset: resets.check,
  withPostApprovalReset: resets.post,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('../../../../lib/post-check-audit', () => ({
  getExistingPostCheckStates: mocks.getExistingStates,
  recordPostCheckChanges: mocks.recordChanges,
}));

vi.mock('../../../../lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.getPermissions,
}));

vi.mock('../../../../lib/user-groups/route-helpers', () => ({
  hasUserGroupPostInWorkspace: mocks.hasPost,
  resolveRequestActorAuthUid: mocks.resolveActor,
  resolveUserGroupRouteWorkspaceId: mocks.resolveWorkspaceId,
}));

import { POST } from './route';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const POST_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR_ID = '55555555-5555-4555-8555-555555555555';

describe('shared group-check collection route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resets.check.mockImplementation(async (_db, _scope, checks) => checks);
    const membershipQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [{ user_id: USER_ID }, { user_id: ACTOR_ID }],
        error: null,
      }),
    };
    mocks.createAdminClient.mockResolvedValue({
      from: vi.fn(() => membershipQuery),
      schema: vi.fn(() => ({
        from: vi.fn(() => ({ upsert: mocks.upsert })),
      })),
    });
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn(() => false),
    });
    mocks.getExistingStates.mockResolvedValue(new Map());
    mocks.hasPost.mockResolvedValue(true);
    mocks.recordChanges.mockResolvedValue(undefined);
    mocks.resolveActor.mockResolvedValue(ACTOR_ID);
    mocks.resolveWorkspaceId.mockResolvedValue(WORKSPACE_ID);
    mocks.upsert.mockResolvedValue({ error: null });
  });

  it('saves a scoped post check for an authorized satellite request', async () => {
    const request = new Request(
      `https://contacts.tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/user-groups/${GROUP_ID}/group-checks`,
      {
        body: JSON.stringify({
          is_completed: true,
          notes: 'Finished',
          post_id: POST_ID,
          user_id: USER_ID,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      }
    );

    const response = await POST(request, {
      params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
    });

    expect(response.status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenCalledWith(WORKSPACE_ID, request);
    expect(mocks.hasPost).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: GROUP_ID,
        postId: POST_ID,
        wsId: WORKSPACE_ID,
      })
    );
    expect(mocks.upsert).toHaveBeenCalledWith(
      [
        {
          is_completed: true,
          notes: 'Finished',
          post_id: POST_ID,
          user_id: USER_ID,
        },
      ],
      { onConflict: 'post_id,user_id' }
    );
    expect(mocks.recordChanges).toHaveBeenCalledWith(expect.anything(), {
      changedBy: ACTOR_ID,
      changes: [
        {
          new_is_completed: true,
          previous_is_completed: null,
          user_id: USER_ID,
        },
      ],
      postId: POST_ID,
    });
  });

  it('does not write when the caller lacks post-update permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn(() => true),
    });
    const request = new Request(
      `https://contacts.tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/user-groups/${GROUP_ID}/group-checks`,
      {
        body: JSON.stringify({
          is_completed: false,
          post_id: POST_ID,
          user_id: USER_ID,
        }),
        method: 'POST',
      }
    );

    const response = await POST(request, {
      params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
    });

    expect(response.status).toBe(403);
    expect(mocks.hasPost).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it('preserves omitted notes in mixed completion and note changes', async () => {
    const request = new Request(
      `https://contacts.tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/user-groups/${GROUP_ID}/group-checks`,
      {
        method: 'POST',
        body: JSON.stringify([
          { post_id: POST_ID, user_id: USER_ID, is_completed: true },
          {
            post_id: POST_ID,
            user_id: ACTOR_ID,
            is_completed: false,
            notes: null,
          },
        ]),
      }
    );
    const response = await POST(request, {
      params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.upsert).toHaveBeenNthCalledWith(
      1,
      [{ post_id: POST_ID, user_id: USER_ID, is_completed: true }],
      { onConflict: 'post_id,user_id' }
    );
    expect(mocks.upsert).toHaveBeenNthCalledWith(
      2,
      [
        {
          post_id: POST_ID,
          user_id: ACTOR_ID,
          is_completed: false,
          notes: null,
        },
      ],
      { onConflict: 'post_id,user_id' }
    );
  });

  it('rejects duplicate users before any database writes', async () => {
    const request = new Request(
      `https://contacts.tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/user-groups/${GROUP_ID}/group-checks`,
      {
        method: 'POST',
        body: JSON.stringify([
          { post_id: POST_ID, user_id: USER_ID, is_completed: true },
          {
            post_id: POST_ID,
            user_id: USER_ID,
            is_completed: false,
            notes: 'Later value',
          },
        ]),
      }
    );
    expect(
      (
        await POST(request, {
          params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
        })
      ).status
    ).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.recordChanges).not.toHaveBeenCalled();
  });

  it('does not acknowledge success if the note batch fails', async () => {
    mocks.upsert
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { message: 'Database error' } });
    const request = new Request(
      `https://contacts.tuturuuu.com/api/v1/workspaces/${WORKSPACE_ID}/user-groups/${GROUP_ID}/group-checks`,
      {
        method: 'POST',
        body: JSON.stringify([
          { post_id: POST_ID, user_id: USER_ID, is_completed: true },
          {
            post_id: POST_ID,
            user_id: ACTOR_ID,
            is_completed: false,
            notes: 'Comment',
          },
        ]),
      }
    );
    expect(
      (
        await POST(request, {
          params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
        })
      ).status
    ).toBe(500);
    expect(mocks.recordChanges).not.toHaveBeenCalled();
  });

  it('saves the reset of an editor who cannot approve posts', async () => {
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn((name: string) => name === 'approve_posts'),
    });
    resets.check.mockImplementation(async (_db, _scope, checks) =>
      checks.map((check: object) => ({ ...check, reset_approval: true }))
    );
    const save = () =>
      POST(
        new Request('https://contacts.tuturuuu.com/api/checks', {
          method: 'POST',
          body: JSON.stringify({
            is_completed: true,
            post_id: POST_ID,
            user_id: USER_ID,
          }),
        }),
        {
          params: Promise.resolve({ groupId: GROUP_ID, wsId: WORKSPACE_ID }),
        }
      );

    expect((await save()).status).toBe(200);
    expect(resets.check).toHaveBeenCalledWith(
      expect.anything(),
      { canApprove: false, postId: POST_ID, wsId: WORKSPACE_ID },
      [expect.objectContaining({ user_id: USER_ID })]
    );
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith(
      [
        expect.objectContaining({
          approval_status: 'PENDING',
          approved_by: null,
          user_id: USER_ID,
        }),
      ],
      { onConflict: 'post_id,user_id' }
    );

    resets.check.mockRejectedValue(new Error('unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await save()).status).toBe(500);
    expect(mocks.upsert).toHaveBeenCalledOnce();
  });
});
