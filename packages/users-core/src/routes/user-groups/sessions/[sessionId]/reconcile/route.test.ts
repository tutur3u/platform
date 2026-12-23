import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ list: vi.fn(), reconcile: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => 'admin',
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: async () => ({
    withoutPermission: () => false,
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: async () => 'workspace',
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-cancelled-days', () => ({
  describeCancelledDays: mocks.list,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-schedule', () => ({
  previewDetachedUserGroupSessionReconciliation: vi.fn(),
  reconcileDetachedUserGroupSession: mocks.reconcile,
}));

import { POST } from './route';

const attach = async (mode?: string) => {
  const response = await POST(
    new Request('http://localhost/reconcile', {
      body: JSON.stringify({ mode }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }),
    { params: Promise.resolve({ sessionId: 'session', wsId: 'workspace' }) }
  );
  return response.json();
};

describe('attaching a session to a weekly schedule', () => {
  const cancelledDays = { oneByOne: ['2026-12-20'], restorable: [] };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue({ cancelledDays });
    mocks.reconcile.mockResolvedValue({ id: 'session', seriesId: 'series' });
  });

  it.each([
    [undefined, false],
    ['weekly', false],
    ['convert_weekly', true],
  ])(
    'names cancelled days when it fills other days too (%s)',
    async (mode, isNewSchedule) => {
      expect(await attach(mode)).toMatchObject({ cancelledDays });
      expect(mocks.list).toHaveBeenCalledWith({
        isNewSchedule,
        seriesId: 'series',
        supabase: 'admin',
        wsId: 'workspace',
      });
    }
  );

  it.each(['exact', 'snap'])(
    'names none when only this session changes (%s)',
    async (mode) => {
      expect(await attach(mode)).not.toHaveProperty('cancelledDays');
    }
  );
});
