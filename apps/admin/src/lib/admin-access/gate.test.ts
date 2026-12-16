import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminAccessGrant } from './sections';

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  loadGrants: vi.fn(),
  record: vi.fn(),
  resolveActor: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSessionUser,
}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: mocks.resolveActor,
}));
vi.mock('@tuturuuu/utils/app-coordination-token', () => ({
  isAppCoordinationToken: (token: string | undefined) => token === 'app-token',
}));
vi.mock('./store', () => ({
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
}));

import { authorizeAdminSection, recordGranteeWriteRefusal } from './gate';

const future = () => new Date(Date.now() + 86_400_000).toISOString();

function grant(overrides: Partial<AdminAccessGrant> = {}): AdminAccessGrant {
  return {
    canWrite: false,
    email: 'auditor@example.com',
    expiresAt: future(),
    id: 'grant-1',
    revokedAt: null,
    role: 'auditor',
    sections: ['changelog', 'deployments'],
    ...overrides,
  };
}

const rootOk = async () => ({ ok: true as const, marker: 'root' });
const rootDenied = (status: number) => async () => ({
  ok: false as const,
  response: new Response(null, { status }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSessionUser.mockResolvedValue({ id: 'user-1' });
  mocks.loadGrants.mockResolvedValue([]);
});

describe('authorizeAdminSection', () => {
  it('admits a root administrator without reading grants', async () => {
    const result = await authorizeAdminSection({
      mode: 'write',
      root: rootOk,
      section: 'changelog',
    });
    expect(result).toMatchObject({ ok: true, via: 'root' });
    expect(mocks.loadGrants).not.toHaveBeenCalled();
  });

  it('keeps a signed-out 401 without reading grants', async () => {
    const result = await authorizeAdminSection({
      mode: 'read',
      root: rootDenied(401),
      section: 'deployments',
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.response.status).toBe(401);
    expect(mocks.loadGrants).not.toHaveBeenCalled();
  });

  it('denies by default: no grant keeps the root denial', async () => {
    const result = await authorizeAdminSection({
      mode: 'read',
      root: rootDenied(403),
      section: 'deployments',
    });
    expect(!result.ok && result.response.status).toBe(403);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('admits an auditor reading a granted section', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    const result = await authorizeAdminSection({
      mode: 'read',
      root: rootDenied(403),
      section: 'deployments',
    });
    expect(result).toMatchObject({ ok: true, userId: 'user-1', via: 'grant' });
  });

  it('denies an auditor a section outside the grant', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    const result = await authorizeAdminSection({
      mode: 'read',
      root: rootDenied(403),
      section: 'billing',
    });
    expect(result.ok).toBe(false);
  });

  it('refuses and audits an auditor write attempt', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    const result = await authorizeAdminSection({
      mode: 'write',
      path: '/api/v1/infrastructure/changelog',
      root: rootDenied(403),
      section: 'changelog',
    });
    expect(!result.ok && result.response.status).toBe(403);
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'write_denied',
        actorId: 'user-1',
        grantId: 'grant-1',
        path: '/api/v1/infrastructure/changelog',
        section: 'changelog',
      })
    );
  });

  it('admits a staff write on a writable section only', async () => {
    mocks.loadGrants.mockResolvedValue([
      grant({ canWrite: true, role: 'staff' }),
    ]);
    const changelog = await authorizeAdminSection({
      mode: 'write',
      root: rootDenied(403),
      section: 'changelog',
    });
    expect(changelog).toMatchObject({ ok: true, via: 'grant' });
    const deployments = await authorizeAdminSection({
      mode: 'write',
      root: rootDenied(403),
      section: 'deployments',
    });
    expect(!deployments.ok && deployments.response.status).toBe(403);
  });

  it('denies an expired or revoked grant even if the store returned it', async () => {
    mocks.loadGrants.mockResolvedValue([
      grant({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
      grant({ id: 'grant-2', revokedAt: new Date().toISOString() }),
    ]);
    const result = await authorizeAdminSection({
      mode: 'read',
      root: rootDenied(403),
      section: 'deployments',
    });
    expect(result.ok).toBe(false);
  });
});

const apiRequest = (authorization?: string) =>
  new Request('https://tuturuuu.com/admin/api/v1/infrastructure/costs', {
    headers: authorization ? { authorization } : {},
  });

describe('grant checks on API requests', () => {
  beforeEach(() => {
    mocks.resolveActor.mockResolvedValue({ user: { id: 'request-user' } });
    mocks.loadGrants.mockResolvedValue([grant()]);
  });

  it('resolves the grantee from the request, as the root check does', async () => {
    const result = await authorizeAdminSection({
      mode: 'read',
      request: apiRequest('Bearer app-token'),
      root: rootDenied(403),
      section: 'deployments',
    });
    expect(result).toMatchObject({ ok: true, userId: 'request-user' });
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
    expect(mocks.loadGrants).toHaveBeenCalledWith('request-user');
  });

  it.each(['Bearer provider-jwt', 'Bearer ttr_api_key', 'Basic abc'])(
    'never falls back to a grant for the client credential %s',
    async (authorization) => {
      const result = await authorizeAdminSection({
        mode: 'read',
        request: apiRequest(authorization),
        root: rootDenied(403),
        section: 'deployments',
      });
      expect(!result.ok && result.response.status).toBe(403);
      expect(mocks.loadGrants).not.toHaveBeenCalled();
    }
  );
});

describe('recordGranteeWriteRefusal', () => {
  it('records a refused write for a holder of the section', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    await recordGranteeWriteRefusal({
      path: '/api/v1/infrastructure/changelog/1/publish',
      section: 'changelog',
      userId: 'user-1',
    });
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'write_denied',
        actorId: 'user-1',
        grantId: 'grant-1',
        section: 'changelog',
      })
    );
  });

  it('records nothing for an account without a matching grant', async () => {
    mocks.loadGrants.mockResolvedValue([grant({ sections: ['billing'] })]);
    await recordGranteeWriteRefusal({
      path: '/x',
      section: 'changelog',
      userId: 'user-1',
    });
    mocks.loadGrants.mockResolvedValue([]);
    await recordGranteeWriteRefusal({
      path: '/x',
      request: apiRequest(),
      section: null,
    });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('records any grant holder refused a grant change', async () => {
    mocks.resolveActor.mockResolvedValue({ user: { id: 'request-user' } });
    mocks.loadGrants.mockResolvedValue([grant({ sections: ['billing'] })]);
    await recordGranteeWriteRefusal({
      path: '/api/v1/infrastructure/admin-access',
      request: apiRequest('Bearer app-token'),
      section: null,
    });
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'request-user', section: null })
    );
  });
});
