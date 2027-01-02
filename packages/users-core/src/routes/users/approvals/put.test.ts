import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  approvePendingPost: vi.fn(),
  approvePendingPosts: vi.fn(),
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  getWorkspaceUserLinkForUser: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  postCheckMaybeSingle: vi.fn(),
  privateFrom: vi.fn(),
  privateRpc: vi.fn(),
  updatePostCheck: vi.fn(),
  verifySecret: vi.fn(),
}));

vi.mock('../../../lib/approve-pending-post', () => ({
  approvePendingPost: mocks.approvePendingPost,
  approvePendingPosts: mocks.approvePendingPosts,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifySecret: mocks.verifySecret,
}));

vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getWorkspaceUserLinkForUser: mocks.getWorkspaceUserLinkForUser,
}));

import { postReviewDigest } from '../../../lib/post-review-digest';
import { handlePutApprovalsRequest } from './put';

const actor = { email: 'approver@example.com', id: 'platform-user-1' };
const context = { params: Promise.resolve({ wsId: 'workspace-alias' }) };

function createFilterBuilder(result: () => Promise<unknown>) {
  const builder = {
    eq: vi.fn(),
    maybeSingle: result,
    select: result,
  };
  builder.eq.mockReturnValue(builder);
  return builder;
}

const homeworkItem = {
  description: null,
  id: '5b1f3a52-6c1d-4c8e-9a51-0d1c2b3a4f5e',
  max_score: 10,
  title: 'Worksheet',
};
const reviewedCheck = {
  approval_status: 'PENDING',
  homework_results: { [homeworkItem.id]: { completed: true, score: 8 } },
  is_completed: true,
  notes: 'Good work',
  post_id: 'post-1',
  review_revision: 4,
  user_group_posts: {
    content: 'Lesson',
    group_id: 'group-1',
    homework_content: [homeworkItem],
    notes: null,
    post_approval_status: 'APPROVED',
    review_revision: 7,
    title: 'Unit 1',
  },
  user_id: 'recipient-1',
};

describe('Contacts approval mutation handler', () => {
  let updateBuilder: ReturnType<typeof createFilterBuilder>;
  let update: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.approvePendingPost.mockResolvedValue(true);
    mocks.normalizeWorkspaceId.mockResolvedValue('workspace-1');
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_posts',
      withoutPermission: () => false,
    });
    mocks.getWorkspaceUserLinkForUser.mockResolvedValue({
      virtual_user_id: 'workspace-user-1',
    });
    mocks.postCheckMaybeSingle.mockResolvedValue({
      data: reviewedCheck,
      error: null,
    });
    mocks.updatePostCheck.mockResolvedValue({
      data: [{ post_id: 'post-1' }],
      error: null,
    });
    mocks.privateRpc.mockResolvedValue({ data: null, error: null });
    mocks.verifySecret.mockResolvedValue(true);

    const selectBuilder = createFilterBuilder(mocks.postCheckMaybeSingle);
    updateBuilder = createFilterBuilder(mocks.updatePostCheck);
    update = vi.fn().mockReturnValue(updateBuilder);
    mocks.privateFrom.mockImplementation((table: string) => {
      if (table !== 'user_group_post_checks') {
        throw new Error(`Unexpected private table ${table}`);
      }
      return {
        select: vi.fn().mockReturnValue(selectBuilder),
        update,
      };
    });
    mocks.createAdminClient.mockResolvedValue({
      schema: (schema: string) => {
        if (schema !== 'private') {
          throw new Error(`Unexpected schema ${schema}`);
        }
        return { from: mocks.privateFrom, rpc: mocks.privateRpc };
      },
    });
  });

  it('approves a workspace-scoped post recipient with the satellite actor', async () => {
    const request = new Request(
      'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
      {
        body: JSON.stringify({
          action: 'approve',
          itemId: 'post-1:recipient-1',
          kind: 'posts',
        }),
        method: 'PUT',
      }
    );

    const response = await handlePutApprovalsRequest(request, context, actor);

    expect(response.status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      request,
      user: actor,
      wsId: 'workspace-1',
    });
    expect(mocks.getWorkspaceUserLinkForUser).toHaveBeenCalledWith(
      'workspace-1',
      'platform-user-1',
      { authorizationClient: expect.anything() }
    );
    expect(mocks.privateFrom).toHaveBeenCalledWith('user_group_post_checks');
    expect(mocks.privateRpc).toHaveBeenCalledWith(
      'reconcile_orphaned_approved_post_email_queue',
      {
        p_skip_posts: 0,
        p_ws_id: 'workspace-1',
      }
    );
    await expect(response.json()).resolves.toEqual({ success: true });
  });

  it('rejects approval while preserving an in-flight lesson email claim', async () => {
    const claim = {
      status: 'processing',
      batch_id: 'provider-claim',
      claimed_at: '2026-11-30T10:00:00Z',
    };
    const queueUpdate = vi.fn((patch: Record<string, unknown>) => {
      let matchesStatus = false;
      const builder = {
        eq: () => builder,
        in: (column: string, values: string[]) => {
          if (column === 'status') {
            matchesStatus = values.includes(claim.status);
            return builder;
          }
          if (matchesStatus && values.includes('recipient-1'))
            Object.assign(claim, patch);
          return Promise.resolve({ error: null });
        },
      };
      return builder;
    });
    const createAdmin = await mocks.createAdminClient();
    mocks.createAdminClient.mockResolvedValue({
      ...createAdmin,
      from: (table: string) => {
        expect(table).toBe('post_email_queue');
        return { update: queueUpdate };
      },
    });

    const response = await handlePutApprovalsRequest(
      new Request(
        'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
        {
          body: JSON.stringify({
            action: 'reject',
            itemId: 'post-1:recipient-1',
            kind: 'posts',
            reason: 'Review again',
          }),
          method: 'PUT',
        }
      ),
      context,
      actor
    );

    expect(response.status).toBe(200);
    expect(queueUpdate).toHaveBeenCalledOnce();
    expect(claim).toEqual({
      status: 'processing',
      batch_id: 'provider-claim',
      claimed_at: '2026-11-30T10:00:00Z',
    });
  });

  function decide(body: Record<string, unknown>) {
    return handlePutApprovalsRequest(
      new Request(
        'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
        {
          body: JSON.stringify({
            action: 'approve',
            itemId: 'post-1:recipient-1',
            kind: 'posts',
            ...body,
          }),
          method: 'PUT',
        }
      ),
      context,
      actor
    );
  }
  const reviewed = postReviewDigest(
    reviewedCheck.user_group_posts,
    reviewedCheck
  );

  it('approves the content the approver saw, on that revision only', async () => {
    expect((await decide({ reviewed })).status).toBe(200);
    expect(updateBuilder.eq).toHaveBeenCalledWith('review_revision', 4);
  });

  it('approves the post together with the result, and never on a rejection', async () => {
    expect((await decide({ reviewed })).status).toBe(200);
    expect(mocks.approvePendingPost).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'post-1',
      reviewedCheck.user_group_posts,
      'workspace-user-1'
    );
    mocks.approvePendingPost.mockClear();
    mocks.updatePostCheck.mockResolvedValue({ data: [], error: null });
    await decide({ action: 'reject', reason: 'Fix it', reviewed });
    expect(mocks.approvePendingPost).not.toHaveBeenCalled();
  });

  it('leaves the result pending when its post changed meanwhile', async () => {
    mocks.approvePendingPost.mockResolvedValue(false);
    const response = await decide({ reviewed });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'post_changed' });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'post',
      {
        ...reviewedCheck,
        user_group_posts: {
          ...reviewedCheck.user_group_posts,
          content: 'Edited lesson',
        },
      },
    ],
    [
      'homework',
      {
        ...reviewedCheck,
        user_group_posts: {
          ...reviewedCheck.user_group_posts,
          homework_content: [{ ...homeworkItem, title: 'Another worksheet' }],
        },
      },
    ],
    ['comment', { ...reviewedCheck, notes: 'Edited comment' }],
    [
      'mark',
      {
        ...reviewedCheck,
        homework_results: { [homeworkItem.id]: { completed: true, score: 3 } },
      },
    ],
  ])('refuses a decision when the %s changed', async (_part, data) => {
    mocks.postCheckMaybeSingle.mockResolvedValue({ data, error: null });
    for (const body of [{}, { action: 'reject', reason: 'Fix it' }]) {
      const response = await decide({ ...body, reviewed });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'post_changed' });
    }
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a decision that races an edit of the result', async () => {
    mocks.updatePostCheck.mockResolvedValue({ data: [], error: null });
    const response = await decide({ reviewed });
    expect(response.status).toBe(409);
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });

  it('rejects malformed post approval IDs before querying protected data', async () => {
    const request = new Request(
      'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
      {
        body: JSON.stringify({
          action: 'approve',
          itemId: 'not-a-composite-id',
          kind: 'posts',
        }),
        method: 'PUT',
      }
    );

    const response = await handlePutApprovalsRequest(request, context, actor);

    expect(response.status).toBe(400);
    expect(mocks.privateFrom).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid post approval item ID',
    });
  });

  it('does not create an admin client without post approval permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => false,
      withoutPermission: () => true,
    });
    const request = new Request(
      'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
      {
        body: JSON.stringify({
          action: 'approve',
          itemId: 'post-1:recipient-1',
          kind: 'posts',
        }),
        method: 'PUT',
      }
    );

    const response = await handlePutApprovalsRequest(request, context, actor);

    expect(response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  function reportRequest() {
    return new Request(
      'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals',
      {
        method: 'PUT',
        body: JSON.stringify({
          action: 'approve',
          kind: 'reports',
          itemId: 'report-1',
        }),
      }
    );
  }

  function reportStore(found = true) {
    const select = {
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: found ? { id: 'report-1', feedback: 'Teacher comment' } : null,
        error: null,
      }),
    };
    select.eq.mockReturnValue(select);
    const eq = vi.fn();
    const mutation = {
      eq,
      select: vi
        .fn()
        .mockResolvedValue({ data: [{ id: 'report-1' }], error: null }),
    };
    eq.mockReturnValue(mutation);
    const update = vi.fn().mockReturnValue(mutation);
    mocks.privateFrom.mockImplementation((table: string) => {
      if (table === 'external_user_monthly_reports_workspace_view')
        return { select: vi.fn().mockReturnValue(select) };
      if (table === 'external_user_monthly_reports') return { update };
      throw new Error(`Unexpected report table ${table}`);
    });
    return { select, update, eq };
  }

  it('approves a report with approval permission alone, using the linked actor and scoped report', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_reports',
    });
    const store = reportStore();
    const request = reportRequest();
    const response = await handlePutApprovalsRequest(request, context, actor);
    expect(response.status).toBe(200);
    expect(store.select.eq).toHaveBeenCalledWith('user_ws_id', 'workspace-1');
    expect(store.select.eq).toHaveBeenCalledWith('id', 'report-1');
    expect(store.update).toHaveBeenCalledWith(
      expect.objectContaining({
        report_approval_status: 'APPROVED',
        approved_by: 'workspace-user-1',
      })
    );
    expect(store.eq).toHaveBeenCalledWith('id', 'report-1');
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      request,
      user: actor,
      wsId: 'workspace-1',
    });
    expect(mocks.verifySecret).not.toHaveBeenCalled();
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });

  it('does not grant report approval to a content editor without approval authority', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'update_user_groups_reports',
    });
    const response = await handlePutApprovalsRequest(
      reportRequest(),
      context,
      actor
    );
    expect(response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('does not mutate a report outside the current workspace', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_reports',
    });
    const store = reportStore(false);
    const response = await handlePutApprovalsRequest(
      reportRequest(),
      context,
      actor
    );
    expect(response.status).toBe(404);
    expect(store.select.eq).toHaveBeenCalledWith('user_ws_id', 'workspace-1');
    expect(store.update).not.toHaveBeenCalled();
  });

  it('requires an actor linked to the workspace before report approval', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_reports',
    });
    mocks.getWorkspaceUserLinkForUser.mockResolvedValue(null);
    const response = await handlePutApprovalsRequest(
      reportRequest(),
      context,
      actor
    );
    expect(response.status).toBe(403);
    expect(mocks.privateFrom).not.toHaveBeenCalled();
  });
});
