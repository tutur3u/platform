import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  hasPost: vi.fn(),
  revalidateUserGroupCache: vi.fn(),
  resolveWorkspaceId: vi.fn(),
}));

const extras = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../../../../lib/education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return extras.enabled;
  },
}));
const resets = vi.hoisted(() => ({ check: vi.fn(), post: vi.fn() }));
vi.mock('../../../../../lib/post-approval-reset', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withCheckApprovalReset: resets.check,
  withPostApprovalReset: resets.post,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('../../../../../lib/user-groups/revalidate', () => ({
  revalidateUserGroupCache: mocks.revalidateUserGroupCache,
}));
vi.mock('../../../../../lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.getPermissions,
}));
vi.mock('../../../../../lib/user-groups/route-helpers', () => ({
  hasUserGroupPostInWorkspace: mocks.hasPost,
  resolveUserGroupRouteWorkspaceId: mocks.resolveWorkspaceId,
}));

import { DELETE, PUT } from './route';

const WS_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000002';
const POST_ID = '30000000-0000-4000-8000-000000000003';
const routeParams = {
  params: Promise.resolve({ groupId: GROUP_ID, postId: POST_ID, wsId: WS_ID }),
};

function adminClient() {
  const maybeSingle = vi.fn().mockResolvedValue({
    data: { id: POST_ID },
    error: null,
  });
  const select = vi.fn(() => ({ maybeSingle }));
  const secondEq = vi.fn(() => ({ select }));
  const firstEq = vi.fn(() => ({ eq: secondEq }));
  const update = vi.fn(() => ({ eq: firstEq }));
  const deletePost = vi.fn(() => ({ eq: firstEq }));
  const client = {
    schema: vi.fn(() => ({
      from: vi.fn(() => ({ delete: deletePost, update })),
    })),
  };
  return { client, deletePost, update };
}

describe('Contacts-compatible user group post mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    extras.enabled = false;
    resets.post.mockImplementation(async (_db, _scope, patch) => patch);
    mocks.resolveWorkspaceId.mockResolvedValue(WS_ID);
    mocks.getPermissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.hasPost.mockResolvedValue(true);
  });

  it('updates a workspace-scoped post', async () => {
    const { client, update } = adminClient();
    mocks.createAdminClient.mockResolvedValue(client);

    const response = await PUT(
      new Request('https://contacts.tuturuuu.com/api/posts', {
        body: JSON.stringify({ notes: 'Updated note' }),
        method: 'PUT',
      }),
      routeParams
    );

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ notes: 'Updated note' });
    expect(mocks.hasPost).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: GROUP_ID,
        postId: POST_ID,
        wsId: WS_ID,
      })
    );
    expect(mocks.revalidateUserGroupCache).toHaveBeenCalledWith(GROUP_ID);
  });

  it('refuses formatting and work to hand in while the extras are off', async () => {
    const { client, update } = adminClient();
    mocks.createAdminClient.mockResolvedValue(client);
    const id = '50000000-0000-4000-8000-000000000005';
    const put = async (body: unknown) =>
      (
        await PUT(
          new Request('https://contacts.tuturuuu.com/api/posts', {
            body: JSON.stringify(body),
            method: 'PUT',
          }),
          routeParams
        )
      ).status;
    const homework = (details: object) => ({
      homework_content: [
        { id, title: 'Write', description: null, max_score: null },
      ],
      homework_details: { note: null, items: {}, ...details },
    });
    const formatted = {
      formatted_content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Read' }] },
        ],
      },
    };
    const handIn = homework({
      hand_in: { [id]: { text: { required: true } } },
    });

    expect(await put(formatted)).toBe(400);
    expect(await put(handIn)).toBe(400);
    expect(update).not.toHaveBeenCalled();
    expect(await put(homework({}))).toBe(200);

    extras.enabled = true;
    expect(await put(formatted)).toBe(200);
    expect(await put(handIn)).toBe(200);
  });

  it('saves a file only once it was checked for this workspace', async () => {
    extras.enabled = true;
    const mediaId = '40000000-0000-4000-8000-000000000004';
    const kept: unknown[] = [];
    let found = [{ id: mediaId }];
    const query: Record<string, unknown> = {};
    for (const name of ['eq', 'in', 'not', 'is']) {
      query[name] = (...args: unknown[]) => {
        kept.push([name, ...args]);
        return query;
      };
    }
    query.select = async () => ({ data: found, error: null });
    const { client, update } = adminClient();
    const posts = client.schema();
    client.schema.mockReturnValue({
      from: vi.fn((table?: string) =>
        table === 'user_group_post_media'
          ? { update: () => query }
          : posts.from()
      ),
    } as never);
    mocks.createAdminClient.mockResolvedValue(client);
    const save = () =>
      PUT(
        new Request('https://contacts.tuturuuu.com/api/posts', {
          body: JSON.stringify({
            content: '',
            formatted_content: {
              type: 'doc',
              content: [
                {
                  type: 'media',
                  attrs: { mediaId, kind: 'image', width: 4, height: 3 },
                },
              ],
            },
          }),
          method: 'PUT',
        }),
        routeParams
      );

    expect((await save()).status).toBe(200);
    expect(kept).toEqual([
      ['eq', 'ws_id', WS_ID],
      ['in', 'id', [mediaId]],
      ['not', 'ready_at', 'is', null],
      ['is', 'removing_at', null],
    ]);
    expect(update).toHaveBeenCalledOnce();

    found = [];
    expect((await save()).status).toBe(400);
    expect(update).toHaveBeenCalledOnce();
  });

  it('deletes a workspace-scoped post', async () => {
    const { client, deletePost } = adminClient();
    mocks.createAdminClient.mockResolvedValue(client);

    const response = await DELETE(
      new Request('https://contacts.tuturuuu.com/api/posts', {
        method: 'DELETE',
      }),
      routeParams
    );

    expect(response.status).toBe(200);
    expect(deletePost).toHaveBeenCalledOnce();
    expect(mocks.revalidateUserGroupCache).toHaveBeenCalledWith(GROUP_ID);
  });

  it('does not mutate a post outside the workspace and group', async () => {
    mocks.hasPost.mockResolvedValue(false);
    const { client, update } = adminClient();
    mocks.createAdminClient.mockResolvedValue(client);

    const response = await PUT(
      new Request('https://contacts.tuturuuu.com/api/posts', {
        body: JSON.stringify({ title: 'Blocked' }),
        method: 'PUT',
      }),
      routeParams
    );

    expect(response.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });

  it('checks the method-specific permission before mutation', async () => {
    const withoutPermission = vi.fn().mockReturnValue(true);
    mocks.getPermissions.mockResolvedValue({ withoutPermission });

    const response = await DELETE(
      new Request('https://contacts.tuturuuu.com/api/posts', {
        method: 'DELETE',
      }),
      routeParams
    );

    expect(response.status).toBe(403);
    expect(withoutPermission).toHaveBeenCalledWith('delete_user_groups_posts');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('saves the reset of an editor who cannot approve posts', async () => {
    const { client, update } = adminClient();
    mocks.createAdminClient.mockResolvedValue(client);
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: (name: string) => name === 'approve_posts',
    });
    resets.post.mockResolvedValue({
      notes: 'New',
      post_approval_status: 'PENDING',
    });
    const put = () =>
      PUT(
        new Request('https://contacts.tuturuuu.com/api/posts', {
          body: JSON.stringify({ notes: 'New' }),
          method: 'PUT',
        }),
        routeParams
      );

    expect((await put()).status).toBe(200);
    expect(resets.post).toHaveBeenCalledWith(
      client,
      { canApprove: false, postId: POST_ID, wsId: WS_ID },
      { notes: 'New' }
    );
    expect(update).toHaveBeenCalledExactlyOnceWith({
      notes: 'New',
      post_approval_status: 'PENDING',
    });

    resets.post.mockRejectedValue(new Error('unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await put()).status).toBe(500);
    expect(update).toHaveBeenCalledOnce();
  });
});
