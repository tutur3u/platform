import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));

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
  cancelUserGroupSession: vi.fn(),
  updateUserGroupSession: mocks.update,
}));

import { PUT } from './route';

const put = async (scope: 'future' | 'once') => {
  const response = await PUT(
    new Request('http://localhost/session', {
      body: JSON.stringify({ scope }),
      method: 'PUT',
    }),
    { params: Promise.resolve({ sessionId: 'session', wsId: 'workspace' }) }
  );
  return { body: await response.json(), status: response.status };
};
const sessions = [{ id: 'session', seriesId: 'series' }];

describe('changing a weekly session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue(sessions);
  });

  it('names the days of the new schedule that are still cancelled', async () => {
    const cancelledDays = { oneByOne: ['2026-12-20'], restorable: [] };
    mocks.list.mockResolvedValue({ cancelledDays });
    expect((await put('future')).body).toMatchObject({
      cancelledDays,
      data: sessions,
    });
    expect(mocks.list).toHaveBeenCalledWith({
      isNewSchedule: false,
      seriesId: 'series',
      supabase: 'admin',
      wsId: 'workspace',
    });
  });

  it('names none when none is cancelled or only one session changes', async () => {
    mocks.list.mockResolvedValue({});
    expect((await put('future')).body).not.toHaveProperty('cancelledDays');

    mocks.list.mockClear();
    mocks.update.mockResolvedValue(sessions[0]);
    expect((await put('once')).body).not.toHaveProperty('cancelledDays');
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
