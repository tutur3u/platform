import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  restoreDays: vi.fn(),
  restoreOne: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => 'admin',
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: async () => 'workspace',
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-cancelled-days', () => ({
  restoreCancelledDays: mocks.restoreDays,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-schedule', () => ({
  restoreUserGroupSession: mocks.restoreOne,
}));

import { POST } from './route';

const day = {
  id: '00000000-0000-4000-8000-000000000001',
  // As the database writes it.
  updatedAt: '2026-12-23T09:00:00.123456+00:00',
};
const target = { sessionId: day.id, supabase: 'admin', wsId: 'workspace' };
const post = (body?: string) =>
  POST(new Request('http://localhost/restore', { body, method: 'POST' }), {
    params: Promise.resolve({ sessionId: day.id, wsId: 'workspace' }),
  });

describe('restoring sessions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.restoreDays.mockResolvedValue([]);
    mocks.restoreOne.mockResolvedValue({ id: day.id });
  });

  it('restores the session itself without a body', async () => {
    expect((await post()).status).toBe(200);
    expect(mocks.restoreOne).toHaveBeenCalledWith(target);
    expect(mocks.restoreDays).not.toHaveBeenCalled();
  });

  it('restores only the listed days with a body', async () => {
    expect((await post(JSON.stringify({ days: [day] }))).status).toBe(200);
    expect(mocks.restoreDays).toHaveBeenCalledWith({ ...target, days: [day] });
    expect(mocks.restoreOne).not.toHaveBeenCalled();
  });

  it.each(['{', '{}', '{"days":[]}', '{"days":[{"id":"1"}]}'])(
    'restores nothing for the body %s',
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(mocks.restoreDays).not.toHaveBeenCalled();
      expect(mocks.restoreOne).not.toHaveBeenCalled();
    }
  );

  it('needs the permission to change classes', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => true });
    expect((await post(JSON.stringify({ days: [day] }))).status).toBe(403);
    expect(mocks.restoreDays).not.toHaveBeenCalled();
  });
});
