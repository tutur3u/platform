import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => 'admin',
}));
vi.mock(
  '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope',
  () => ({ getGroupRouteReadScope: vi.fn() })
);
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
  createUserGroupSession: mocks.create,
  listUserGroupSessions: vi.fn(),
}));

import { POST } from './route';

const post = async () => {
  const response = await POST(
    new Request('http://localhost/sessions', {
      body: JSON.stringify({
        endTimezone: 'Asia/Ho_Chi_Minh',
        endsAt: '2026-12-26T04:00:00.000Z',
        groupId: '00000000-0000-4000-8000-000000000101',
        startTimezone: 'Asia/Ho_Chi_Minh',
        startsAt: '2026-12-26T02:30:00.000Z',
      }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: 'workspace' }) }
  );
  return response.json();
};
const session = { id: 'session', seriesId: 'series' };

describe('creating sessions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue({ cancelledBefore: ['2026-12-27'] });
  });

  it('names the days of a new weekly schedule that were cancelled before', async () => {
    mocks.create.mockResolvedValue([session]);
    expect(await post()).toEqual({
      cancelledBefore: ['2026-12-27'],
      data: [session],
      message: 'success',
    });
    expect(mocks.list).toHaveBeenCalledWith({
      isNewSchedule: true,
      seriesId: 'series',
      supabase: 'admin',
      wsId: 'workspace',
    });
  });

  it('names none for a single session', async () => {
    mocks.create.mockResolvedValue({ ...session, seriesId: null });
    expect(await post()).not.toHaveProperty('cancelledBefore');
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
