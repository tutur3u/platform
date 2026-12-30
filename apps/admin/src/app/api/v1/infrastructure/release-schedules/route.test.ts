import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real authorization helper runs; only the actor and its root-workspace
// permissions are fixtures, so these tests prove the guard is wired.
const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  granted: new Set<string>(),
  membership: 'MEMBER',
  schedules: vi.fn(),
  sessionUser: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => mocks.sessionUser(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: unknown[]) => mocks.getPermissions(...args),
}));
vi.mock('@/lib/release-schedules/schedules.server', () => ({
  getReleaseSchedules: (...args: unknown[]) => mocks.schedules(...args),
}));

import * as route from './route';

describe('release schedules route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.granted = new Set(['view_infrastructure']);
    mocks.membership = 'MEMBER';
    mocks.sessionUser.mockResolvedValue({ id: 'admin-1' });
    mocks.getPermissions.mockImplementation(
      async ({ wsId }: { wsId: string }) =>
        wsId === ROOT_WORKSPACE_ID
          ? {
              membershipType: mocks.membership,
              containsPermission: (permission: string) =>
                mocks.granted.has(permission),
            }
          : null
    );
    mocks.schedules.mockResolvedValue({ rows: [] });
  });

  it('answers an infrastructure viewer, and no cache keeps it', async () => {
    const response = await route.GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.schedules).toHaveBeenCalledExactlyOnceWith('admin-1');
  });

  it('answers 401 to a signed-out visitor, reading nothing', async () => {
    mocks.sessionUser.mockResolvedValue(null);
    expect((await route.GET()).status).toBe(401);
    expect(mocks.schedules).not.toHaveBeenCalled();
  });

  // Also a section grantee: their grant is no root permission.
  it('answers 403 to a root member without the permission', async () => {
    mocks.granted = new Set(['manage_workspace_secrets']);
    expect((await route.GET()).status).toBe(403);
    expect(mocks.schedules).not.toHaveBeenCalled();
  });

  it('answers 403 to a root guest who has the permission', async () => {
    mocks.membership = 'GUEST';
    expect((await route.GET()).status).toBe(403);
    expect(mocks.schedules).not.toHaveBeenCalled();
  });

  it('only reads', () => {
    expect(Object.keys(route)).toEqual(['GET']);
  });

  it('answers 500 without detail when a reading throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.schedules.mockRejectedValue(new Error('token=secret'));
    const response = await route.GET();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
  });
});
