import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminAccessGrant } from './sections';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  loadGrants: vi.fn(),
  record: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('./grant-records', () => ({
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
}));

import { runAdminAccessPageGate } from './page-gate';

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadGrants.mockResolvedValue([]);
  mocks.getPermissions.mockResolvedValue(null);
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

  it('sends a grantee on the overview to their first section', async () => {
    mocks.loadGrants.mockResolvedValue([grant({ sections: ['billing'] })]);
    expect(
      await runAdminAccessPageGate({ pathname: '/internal', userId: 'user-1' })
    ).toEqual({ kind: 'redirect', to: '/internal/costs' });
  });

  it('confines a grantee whose root check fails to load', async () => {
    mocks.loadGrants.mockResolvedValue([grant()]);
    mocks.getPermissions.mockRejectedValue(new Error('unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'redirect', to: '/internal/deployments' });
  });
});
