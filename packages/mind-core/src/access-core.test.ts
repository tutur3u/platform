import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyMindWorkspaceAccess } from './access-core';

const mocks = vi.hoisted(() => ({
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('next/navigation', () => {
  throw new Error('access-core loaded next/navigation');
});

vi.mock('next/server', () => {
  throw new Error('access-core loaded next/server');
});

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: (...args: unknown[]) =>
    mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: (...args: unknown[]) =>
    mocks.verifyWorkspaceMembershipType(...args),
}));

describe('verifyMindWorkspaceAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.normalizeWorkspaceId.mockResolvedValue('workspace-id');
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      membershipType: 'MEMBER',
      ok: true,
    });
  });

  it('has no Next.js runtime import', () => {
    const source = readFileSync(
      new URL('./access-core.ts', import.meta.url),
      'utf8'
    );

    expect(source).not.toMatch(/from\s+['"]next\//);
    expect(source).not.toMatch(/require\(\s*['"]next\//);
  });

  it('normalizes the workspace and accepts a member', async () => {
    const supabase = { from: vi.fn() };

    const access = await verifyMindWorkspaceAccess({
      supabase: supabase as never,
      userId: 'user-1',
      wsId: 'personal',
    });

    expect(access).toEqual({ normalizedWsId: 'workspace-id', ok: true });
    expect(mocks.normalizeWorkspaceId).toHaveBeenCalledWith(
      'personal',
      supabase
    );
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
      requiredType: 'MEMBER',
      supabase,
      userId: 'user-1',
      wsId: 'workspace-id',
    });
  });

  it('uses an injected normalizer instead of the shared helper', async () => {
    const supabase = { from: vi.fn() };
    const normalizeWorkspaceId = vi.fn().mockResolvedValue('injected-id');

    const access = await verifyMindWorkspaceAccess({
      normalizeWorkspaceId,
      supabase: supabase as never,
      userId: 'user-1',
      wsId: 'personal',
    });

    expect(access).toEqual({ normalizedWsId: 'injected-id', ok: true });
    expect(normalizeWorkspaceId).toHaveBeenCalledWith('personal', supabase);
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
      requiredType: 'MEMBER',
      supabase,
      userId: 'user-1',
      wsId: 'injected-id',
    });
  });

  it('returns 422 when workspace normalization fails', async () => {
    mocks.normalizeWorkspaceId.mockRejectedValue(new Error('missing'));

    const access = await verifyMindWorkspaceAccess({
      supabase: { from: vi.fn() } as never,
      userId: 'user-1',
      wsId: 'personal',
    });

    expect(access).toEqual({
      error: 'Invalid workspace identifier',
      ok: false,
      status: 422,
    });
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalled();
  });

  it('returns 500 when the membership lookup fails', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      error: 'membership_lookup_failed',
      ok: false,
    });

    const access = await verifyMindWorkspaceAccess({
      supabase: { from: vi.fn() } as never,
      userId: 'user-1',
      wsId: 'workspace-handle',
    });

    expect(access).toEqual({
      error: 'Internal error verifying workspace access',
      ok: false,
      status: 500,
    });
  });

  it('returns 403 when the user is not a workspace member', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      error: 'membership_missing',
      membershipType: null,
      ok: false,
    });

    const access = await verifyMindWorkspaceAccess({
      supabase: { from: vi.fn() } as never,
      userId: 'user-1',
      wsId: 'workspace-handle',
    });

    expect(access).toEqual({
      error: 'Workspace access denied',
      ok: false,
      status: 403,
    });
  });
});
