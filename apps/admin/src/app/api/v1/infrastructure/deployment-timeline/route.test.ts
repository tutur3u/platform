import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real authorization helper runs; only the actor and its root-workspace
// permissions are fixtures, so these tests prove the guard is wired.
const mocks = vi.hoisted(() => ({
  resolveActor: vi.fn(),
  getPermissions: vi.fn(),
  granted: new Set<string>(),
  feed: vi.fn(),
  grants: vi.fn(),
  record: vi.fn(),
  sessionUser: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => mocks.sessionUser(),
}));
vi.mock('@/lib/admin-access/store', () => ({
  loadActiveAdminAccessGrants: (...args: unknown[]) => mocks.grants(...args),
  recordAdminAccessEvent: (...args: unknown[]) => mocks.record(...args),
}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: (...args: unknown[]) =>
    mocks.resolveActor(...args),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: unknown[]) => mocks.getPermissions(...args),
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/deployments-feed/feed.server', () => ({
  getDeploymentFeed: (...args: unknown[]) => mocks.feed(...args),
}));

import { GET } from './route';

const NOW = Date.parse('2026-12-17T03:00:00.000Z');
const FEED = {
  generatedAt: new Date(NOW).toISOString(),
  sources: { coordinator: 'ok', github: 'ok', cloudflare: 'ok' },
  unrecorded: 0,
  commitsPending: 0,
  sourceErrors: {},
  rows: [],
};

const request = (query = '') =>
  GET(
    new Request(
      `http://localhost/api/v1/infrastructure/deployment-timeline${query}`
    )
  );

describe('deployment timeline route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.granted = new Set(['view_infrastructure']);
    mocks.resolveActor.mockResolvedValue({
      user: { id: 'admin-1', email: 'admin@example.com' },
    });
    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(
        wsId === ROOT_WORKSPACE_ID
          ? {
              containsPermission: (permission: string) =>
                mocks.granted.has(permission),
              withoutPermission: (permission: string) =>
                !mocks.granted.has(permission),
            }
          : null
      )
    );
    mocks.feed.mockResolvedValue(FEED);
    mocks.grants.mockResolvedValue([]);
    mocks.sessionUser.mockResolvedValue({ id: 'admin-1' });
  });

  it('serves a private page to an infrastructure viewer, keyed to the actor', async () => {
    const response = await request('?limit=2&status=failed');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.feed).toHaveBeenCalledWith('admin-1');
    expect(await response.json()).toMatchObject({
      groups: [],
      lanes: [],
      matched: 0,
      nextCursor: null,
      retainedFrom: null,
    });
  });

  it('serves a deployments grantee read-only', async () => {
    mocks.granted = new Set();
    mocks.resolveActor.mockResolvedValue({
      user: { id: 'auditor-1', email: 'auditor@example.com' },
    });
    mocks.grants.mockResolvedValue([
      {
        canWrite: false,
        email: 'auditor@example.com',
        expiresAt: null,
        id: 'grant-1',
        revokedAt: null,
        role: 'auditor',
        sections: ['deployments'],
      },
    ]);
    expect((await request()).status).toBe(200);
    expect(mocks.feed).toHaveBeenCalledWith('auditor-1');
  });

  it('answers 401 signed out and 403 without access, reading nothing', async () => {
    mocks.resolveActor.mockResolvedValue(null);
    expect((await request()).status).toBe(401);
    mocks.resolveActor.mockResolvedValue({
      user: { id: 'user-1', email: 'user@example.com' },
    });
    mocks.granted = new Set();
    expect((await request()).status).toBe(403);
    expect(mocks.feed).not.toHaveBeenCalled();
  });

  it('answers 500 without detail when the feed fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.feed.mockRejectedValue(new Error('token=secret'));
    const response = await request();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret');
  });
});
