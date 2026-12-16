import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  db: { tag: 'admin-db' },
  createAdminClient: vi.fn(),
  readWorkspaceSecretValues: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: fx.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-secrets/read', () => ({
  readWorkspaceSecretValues: fx.readWorkspaceSecretValues,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-task-read-access', () => ({
  canReadWorkspaceTasks: vi.fn(),
}));

const queries = await import('./queries');

const wsId = '22222222-3333-4444-8555-666666666666';

beforeEach(() => {
  fx.createAdminClient.mockReset().mockResolvedValue(fx.db);
  fx.readWorkspaceSecretValues.mockReset().mockResolvedValue([]);
});

describe('officeKindEnabled', () => {
  it('defaults to enabled for all workspaces when no secret row exists, using noCookie admin narrow read', async () => {
    expect(await queries.officeKindEnabled(wsId, 'sheet')).toBe(true);
    expect(fx.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    expect(fx.readWorkspaceSecretValues).toHaveBeenCalledWith(fx.db, wsId, [
      'ENABLE_SHEETS',
    ]);

    expect(await queries.officeKindEnabled(wsId, 'slides')).toBe(true);
    expect(fx.readWorkspaceSecretValues).toHaveBeenLastCalledWith(fx.db, wsId, [
      'ENABLE_SLIDES',
    ]);
  });

  it('stays enabled when the secret is explicitly true', async () => {
    fx.readWorkspaceSecretValues.mockResolvedValue([
      { name: 'ENABLE_SLIDES', value: 'true' },
    ]);
    expect(await queries.officeKindEnabled(wsId, 'slides')).toBe(true);
  });

  it('disables when the workspace sets an explicit false kill switch', async () => {
    fx.readWorkspaceSecretValues.mockResolvedValue([
      { name: 'ENABLE_SHEETS', value: 'false' },
    ]);
    expect(await queries.officeKindEnabled(wsId, 'sheet')).toBe(false);

    fx.readWorkspaceSecretValues.mockResolvedValue([
      { name: 'ENABLE_SLIDES', value: ' FALSE ' },
    ]);
    expect(await queries.officeKindEnabled(wsId, 'slides')).toBe(false);
  });

  it('returns false for a blank workspace id without querying', async () => {
    expect(await queries.officeKindEnabled('   ', 'sheet')).toBe(false);
    expect(fx.readWorkspaceSecretValues).not.toHaveBeenCalled();
  });

  it('fails closed by throwing when the database read fails', async () => {
    fx.readWorkspaceSecretValues.mockRejectedValue(new Error('db down'));
    await expect(queries.officeKindEnabled(wsId, 'sheet')).rejects.toThrow(
      'db down'
    );
  });
});

describe('standaloneOfficeKindEnabled', () => {
  it('stays false unless the workspace secret is explicitly true', async () => {
    expect(await queries.standaloneOfficeKindEnabled(wsId, 'slides')).toBe(
      false
    );

    fx.readWorkspaceSecretValues.mockResolvedValue([
      { name: 'ENABLE_SLIDES', value: 'false' },
    ]);
    expect(await queries.standaloneOfficeKindEnabled(wsId, 'slides')).toBe(
      false
    );

    fx.readWorkspaceSecretValues.mockResolvedValue([
      { name: 'ENABLE_SLIDES', value: 'true' },
    ]);
    expect(await queries.standaloneOfficeKindEnabled(wsId, 'slides')).toBe(
      true
    );
  });
});
