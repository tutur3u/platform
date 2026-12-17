import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real authorization helper runs; only the actor and its root-workspace
// permissions are fixtures, so these tests prove the guard is wired.
const mocks = vi.hoisted(() => ({
  resolveActor: vi.fn(),
  getPermissions: vi.fn(),
  granted: new Set<string>(),
  feed: vi.fn(),
  gates: vi.fn(),
  grants: vi.fn(),
  record: vi.fn(),
  sessionUser: vi.fn(),
}));

vi.mock('@/lib/deployments-feed/initial-feed', () => ({
  feedTiming: () => 'coordinator;dur=25, cloudflare;dur=42',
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
  getDeploymentRunGates: (...args: unknown[]) => mocks.gates(...args),
}));

import { GET as getGates } from './runs/[runId]/gates/route';
import { GET } from './route';

const FEED = {
  generatedAt: '2026-12-16T00:00:00.000Z',
  sources: { coordinator: 'ok', github: 'ok', cloudflare: 'unconfigured' },
  rows: [],
};

const feedRequest = () =>
  new Request('http://localhost/api/v1/infrastructure/deployment-feed');
const gatesRequest = (runId: string) =>
  getGates(
    new Request(
      `http://localhost/api/v1/infrastructure/deployment-feed/runs/${runId}/gates`
    ),
    { params: Promise.resolve({ runId }) }
  );

describe('deployment feed routes', () => {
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
    mocks.gates.mockResolvedValue({ available: false });
    mocks.grants.mockResolvedValue([]);
    mocks.sessionUser.mockResolvedValue({ id: 'admin-1' });
  });

  const grant = (sections: string[]) => ({
    canWrite: false,
    email: 'auditor@example.com',
    expiresAt: null,
    id: 'grant-1',
    revokedAt: null,
    role: 'auditor',
    sections,
  });

  it('serves the feed and run gates to a deployments grantee', async () => {
    mocks.granted = new Set();
    mocks.resolveActor.mockResolvedValue({
      user: { id: 'auditor-1', email: 'auditor@example.com' },
    });
    mocks.grants.mockResolvedValue([grant(['deployments'])]);
    const response = await GET(feedRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('Server-Timing')).toBe(
      'coordinator;dur=25, cloudflare;dur=42'
    );
    expect(mocks.feed).toHaveBeenCalledWith('auditor-1');
    expect((await gatesRequest('123')).status).toBe(200);
    expect(mocks.grants).toHaveBeenCalledWith('auditor-1');
  });

  it('refuses a grantee whose grants exclude deployments', async () => {
    mocks.granted = new Set();
    mocks.grants.mockResolvedValue([grant(['billing', 'changelog'])]);
    const response = await GET(feedRequest());
    expect(response.status).toBe(403);
    expect(response.headers.get('Server-Timing')).toBeNull();
    expect((await gatesRequest('123')).status).toBe(403);
    expect(mocks.feed).not.toHaveBeenCalled();
    expect(mocks.gates).not.toHaveBeenCalled();
  });

  it('answers 401 to a signed-out request without reading any source', async () => {
    mocks.resolveActor.mockResolvedValue(null);
    const response = await GET(feedRequest());
    expect(response.status).toBe(401);
    expect(response.headers.get('Server-Timing')).toBeNull();
    expect((await gatesRequest('123')).status).toBe(401);
    expect(mocks.feed).not.toHaveBeenCalled();
    expect(mocks.gates).not.toHaveBeenCalled();
  });

  it('answers 403 to a signed-in non-admin without reading any source', async () => {
    mocks.granted = new Set();
    const response = await GET(feedRequest());
    expect(response.status).toBe(403);
    expect(response.headers.get('Server-Timing')).toBeNull();
    expect((await gatesRequest('123')).status).toBe(403);
    expect(mocks.feed).not.toHaveBeenCalled();
    expect(mocks.gates).not.toHaveBeenCalled();
  });

  it('answers 403 when the user has no root workspace membership', async () => {
    mocks.getPermissions.mockResolvedValue(null);
    const response = await GET(feedRequest());
    expect(response.status).toBe(403);
    expect(response.headers.get('Server-Timing')).toBeNull();
    expect(mocks.feed).not.toHaveBeenCalled();
  });

  it('serves the feed to an infrastructure viewer, keyed to the actor', async () => {
    const response = await GET(feedRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      ...FEED,
      matched: 0,
      total: 0,
      nextCursor: null,
    });
    expect(mocks.feed).toHaveBeenCalledWith('admin-1');
    expect(mocks.getPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: ROOT_WORKSPACE_ID })
    );
  });

  it('hides internal errors behind a generic 500', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.feed.mockRejectedValue(new Error('token=secret'));
    const response = await GET(feedRequest());
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret');
    error.mockRestore();
  });

  it('rejects malformed run ids before reading GitHub', async () => {
    for (const runId of ['0', '-1', 'abc', '1e3', '12345678901234567', '../1'])
      expect((await gatesRequest(runId)).status).toBe(404);
    expect(mocks.gates).not.toHaveBeenCalled();
    mocks.gates.mockResolvedValue({
      available: true,
      gates: [],
      truncated: false,
    });
    const response = await gatesRequest('987654321');
    expect(response.status).toBe(200);
    expect(mocks.gates).toHaveBeenCalledWith(987654321);
  });
});
