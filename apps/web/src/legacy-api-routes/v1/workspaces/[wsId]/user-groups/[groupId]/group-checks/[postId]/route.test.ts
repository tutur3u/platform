import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { DELETE, PUT } from './route';

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));

const checkReset = vi.hoisted(() =>
  vi.fn(async (_db: unknown, _scope: unknown, checks: object[]) => checks)
);
vi.mock(
  '@tuturuuu/users-core/lib/post-approval-reset',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    withCheckApprovalReset: checkReset,
  })
);

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('@tuturuuu/users-core/lib/post-check-participants', () => ({
  validatePostCheckParticipants: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn().mockResolvedValue({
    withoutPermission: () => false,
  }),
}));

vi.mock('@/lib/post-check-audit', () => ({
  getExistingPostCheckStates: vi.fn().mockResolvedValue(new Map()),
  recordPostCheckChanges: vi.fn(),
}));

vi.mock('@/lib/post-email-queue', () => ({
  enqueueApprovedPostEmails: vi.fn(),
}));

vi.mock('@/lib/post-email-queue/enqueue-access', () => ({
  resolvePostEmailEnqueueAccess: vi.fn().mockResolvedValue({ allowed: false }),
}));

afterEach(() => vi.restoreAllMocks());

const userId = '11111111-1111-4111-8111-111111111111';
const check = { user_id: userId, is_completed: true };
const allowedPost = {
  data: { id: 'post', group_id: 'group' },
  error: null,
};

it.each([
  {
    mode: 'single check',
    body: check,
    expectedLog: [
      '[PUT /api/v1/workspaces/workspace/user-groups/group/group-checks/post] Error upserting single user_group_post_check:',
      'Databasereturnedan error',
      'userId: 11111111-1111-4111-8111-111111111111, postId: post',
    ],
  },
  {
    mode: 'multiple checks',
    body: [check],
    expectedLog: [
      '[PUT /api/v1/workspaces/workspace/user-groups/group/group-checks/post] Error upserting multiple user_group_post_checks:',
      'Databasereturnedan error',
      'Attempted to update 1 records',
    ],
  },
])(
  'keeps upsert failure diagnostics on one line for $mode',
  async ({ body, expectedLog }) => {
    const errorMessage = 'Database\rreturned\nan error';
    const result = { error: { message: errorMessage } };
    const update = Object.assign(Promise.resolve(result), {
      eq: vi.fn().mockReturnThis(),
    });
    const from = vi.fn((table: string) =>
      table === 'user_group_posts'
        ? {
            select: () => ({
              eq: vi.fn().mockReturnThis(),
              maybeSingle: async () => allowedPost,
            }),
          }
        : { upsert: () => update }
    );
    const sbAdmin = { schema: () => ({ from }) };
    vi.mocked(createAdminClient).mockResolvedValue(
      sbAdmin as unknown as Awaited<ReturnType<typeof createAdminClient>>
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await PUT(
      new Request('http://localhost', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
      {
        params: Promise.resolve({
          wsId: 'work\r\nspace',
          groupId: 'gro\rup',
          postId: 'po\nst',
        }),
      }
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      message: 'Error updating user_group_post_checks',
      details: errorMessage,
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(...expectedLog);
  }
);

it('keeps delete failure diagnostics on one line', async () => {
  const from = vi.fn((table: string) =>
    table === 'user_group_posts'
      ? {
          select: () => ({
            eq: vi.fn().mockReturnThis(),
            maybeSingle: async () => allowedPost,
          }),
        }
      : {
          delete: () => ({
            eq: () => ({
              in: async () => ({
                error: { message: 'Database\rreturned\nan error' },
              }),
            }),
          }),
        }
  );
  const sbAdmin = { schema: () => ({ from }) };
  vi.mocked(createAdminClient).mockResolvedValue(
    sbAdmin as unknown as Awaited<ReturnType<typeof createAdminClient>>
  );
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});

  const response = await DELETE(
    new Request('http://localhost', {
      method: 'DELETE',
      body: JSON.stringify({ user_ids: [userId] }),
    }),
    {
      params: Promise.resolve({
        wsId: 'work\r\nspace',
        groupId: 'gro\rup',
        postId: 'po\nst',
      }),
    }
  );

  expect(response.status).toBe(500);
  expect(log).toHaveBeenCalledExactlyOnceWith(
    '[DELETE /api/v1/workspaces/workspace/user-groups/group/group-checks/post] Error clearing checks:',
    'Databasereturnedan error'
  );
});

it('puts a changed check back to pending when the editor cannot approve', async () => {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn((table: string) =>
    table === 'user_group_posts'
      ? {
          select: () => ({
            eq: vi.fn().mockReturnThis(),
            maybeSingle: async () => allowedPost,
          }),
        }
      : { upsert }
  );
  vi.mocked(createAdminClient).mockResolvedValue({
    schema: () => ({ from }),
  } as unknown as Awaited<ReturnType<typeof createAdminClient>>);
  vi.mocked(getPermissions).mockResolvedValueOnce({
    withoutPermission: (name: string) => name === 'approve_posts',
  } as unknown as Awaited<ReturnType<typeof getPermissions>>);
  checkReset.mockImplementationOnce(async (_db, _scope, checks) =>
    checks.map((item) => ({ ...item, reset_approval: true }))
  );

  const response = await PUT(
    new Request('http://localhost', {
      method: 'PUT',
      body: JSON.stringify([check]),
    }),
    {
      params: Promise.resolve({
        wsId: 'workspace',
        groupId: 'group',
        postId: 'post',
      }),
    }
  );

  expect(response.status).toBe(200);
  expect(checkReset).toHaveBeenLastCalledWith(
    expect.anything(),
    { canApprove: false, postId: 'post', wsId: 'workspace' },
    [{ ...check, notes: null, post_id: 'post' }]
  );
  expect(upsert).toHaveBeenCalledExactlyOnceWith(
    [expect.objectContaining({ approval_status: 'PENDING', user_id: userId })],
    { onConflict: 'post_id,user_id' }
  );
});
