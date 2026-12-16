import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminAccessGrant } from './sections';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  getSessionUser: vi.fn(),
  loadGrants: vi.fn(),
  record: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSessionUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('./store', () => ({
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
}));

import { authorizeAdminSection, runAdminAccessPageGate } from './gate';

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
  mocks.getPermissions.mockResolvedValue(null);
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

describe('runAdminAccessPageGate', () => {
  it('records the view and continues for an account without grants', async () => {
    const result = await runAdminAccessPageGate({
      pathname: '/internal/secrets',
      userId: 'user-1',
    });
    expect(result).toEqual({ kind: 'continue' });
    expect(mocks.loadGrants).toHaveBeenCalledWith(
      'user-1',
      '/internal/secrets'
    );
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('leaves a root administrator with grants unconfined', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (id: string) => id === 'view_infrastructure',
    });
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
  });

  it('lets a grantee open a granted page', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/deployments',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('redirects a grantee away from any other page and audits it', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'redirect', to: '/internal/deployments' });
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'page_denied',
        path: '/internal/secrets',
      })
    );
  });
});
