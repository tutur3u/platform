import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(() => ({
    schema: () => ({ from: mocks.from }),
    from: mocks.from,
  })),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => ({
    user: { id: 'actor' },
  })),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  getPermissions: mocks.getPermissions,
}));
vi.mock('@/lib/post-email-queue', () => ({
  hasPostEmailBeenSent: vi.fn(async () => false),
}));

function permission(...grants: string[]) {
  return {
    membershipType: 'MEMBER',
    containsPermission: (grant: string) => grants.includes(grant),
  };
}

function send() {
  return POST(
    new Request('http://localhost/api/force-send', {
      method: 'POST',
      body: JSON.stringify({ postId: 'post', userId: 'recipient' }),
    }),
    { params: Promise.resolve({ wsId: 'target' }) }
  );
}

describe('lesson force-send authorization', () => {
  it.each([null, permission()])(
    'refuses a non-member or root member without the operator grant',
    async (root) => {
      mocks.from.mockClear();
      mocks.getPermissions.mockImplementation(async ({ wsId }) =>
        wsId === ROOT_WORKSPACE_ID ? root : null
      );
      expect((await send()).status).toBe(403);
      expect(mocks.from).not.toHaveBeenCalled();
    }
  );

  it('refuses a foreign recipient before any queue or approval write', async () => {
    mocks.getPermissions.mockImplementation(async ({ wsId }) =>
      wsId === 'target' ? permission('send_user_group_post_emails') : null
    );
    const update = vi.fn();
    mocks.from.mockClear().mockReturnValue({
      update,
      select: () => ({
        eq() {
          return this;
        },
        maybeSingle: async () => ({
          data: { user: { ws_id: 'foreign' } },
          error: null,
        }),
      }),
    });
    expect((await send()).status).toBe(404);
    expect(update).not.toHaveBeenCalled();
    expect(mocks.from).toHaveBeenCalledOnce();
  });

  it.each([
    [permission('send_user_group_post_emails'), null],
    [null, permission('manage_workspace_roles')],
  ])(
    'allows the target sender and the root operator to reach the scoped recipient lookup',
    async (target, root) => {
      mocks.from.mockReturnValue({
        select: () => ({
          eq() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      });
      mocks.getPermissions.mockImplementation(async ({ wsId }) =>
        wsId === ROOT_WORKSPACE_ID ? root : target
      );
      expect((await send()).status).toBe(404);
    }
  );
});
