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
  lookupActiveAdminAccessGrants: mocks.loadGrants,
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
  mocks.loadGrants.mockResolvedValue({ grants: [], ok: true });
  mocks.getPermissions.mockResolvedValue(null);
});

const withGrants = (...grants: AdminAccessGrant[]) =>
  mocks.loadGrants.mockResolvedValue({ grants, ok: true });
const asRoot = () =>
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (id: string) => id === 'view_infrastructure',
  });

describe('runAdminAccessPageGate', () => {
  it('continues without recording anything for an account with no access', async () => {
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
    expect(mocks.loadGrants).toHaveBeenCalledWith('user-1');
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('records a root administrator view, unconfined even with grants', async () => {
    asRoot();
    withGrants(grant());
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/costs',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
    expect(mocks.record).toHaveBeenCalledOnce();
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'page_view',
        path: '/internal/costs',
        section: 'billing',
      })
    );
  });

  it('records nothing for a prefetch', async () => {
    asRoot();
    await runAdminAccessPageGate({
      pathname: '/internal',
      prefetch: true,
      userId: 'user-1',
    });
    withGrants(grant());
    mocks.getPermissions.mockResolvedValue(null);
    await runAdminAccessPageGate({
      pathname: '/internal/deployments',
      prefetch: true,
      userId: 'user-1',
    });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('lets a grantee open a granted page and records one view', async () => {
    withGrants(grant());
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/deployments',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
    expect(mocks.record).toHaveBeenCalledOnce();
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'page_view',
        grantId: 'grant-1',
        section: 'deployments',
      })
    );
  });

  it('redirects a grantee away from any other page and records only the denial', async () => {
    withGrants(grant());
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'redirect', to: '/internal/deployments' });
    expect(mocks.record).toHaveBeenCalledOnce();
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'page_denied',
        path: '/internal/secrets',
      })
    );
  });

  it('sends a grantee on the overview to their first section', async () => {
    withGrants(grant({ sections: ['billing'] }));
    expect(
      await runAdminAccessPageGate({ pathname: '/internal', userId: 'user-1' })
    ).toEqual({ kind: 'redirect', to: '/internal/costs' });
  });

  it('confines a grantee whose root check fails to load', async () => {
    withGrants(grant());
    mocks.getPermissions.mockRejectedValue(new Error('unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'redirect', to: '/internal/deployments' });
  });

  it('fails closed when grants cannot be read for a non-root account', async () => {
    mocks.loadGrants.mockResolvedValue({ ok: false });
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal/secrets',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'unavailable' });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('keeps a root administrator working when grants cannot be read', async () => {
    asRoot();
    mocks.loadGrants.mockResolvedValue({ ok: false });
    expect(
      await runAdminAccessPageGate({
        pathname: '/internal',
        userId: 'user-1',
      })
    ).toEqual({ kind: 'continue' });
  });
});
