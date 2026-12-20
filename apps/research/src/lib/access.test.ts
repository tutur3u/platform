import { describe, expect, it, vi } from 'vitest';
import { type ResearchAccessDeps, resolveResearchAccess } from './access';

function deps(overrides: Partial<ResearchAccessDeps> = {}): ResearchAccessDeps {
  return {
    isStaff: () => true,
    getUserId: async () => 'user-1',
    getMemberWorkspaceId: async () => '00000000-0000-0000-0000-000000000000',
    isResearchEnabled: async () => true,
    ...overrides,
  };
}

describe('resolveResearchAccess', () => {
  it('refuses a generic member before the first privileged lookup', async () => {
    const getMemberWorkspaceId = vi.fn();
    await expect(
      resolveResearchAccess(
        'internal',
        deps({ isStaff: () => false, getMemberWorkspaceId })
      )
    ).resolves.toEqual({ kind: 'not-found' });
    expect(getMemberWorkspaceId).not.toHaveBeenCalled();
  });

  it.each(['personal', 'another', '33333333-3333-4333-8333-333333333333'])(
    'refuses %s even for staff with a flag',
    async (id) => {
      const getMemberWorkspaceId = vi.fn(
        async () => '00000000-0000-0000-0000-000000000000'
      );
      await expect(
        resolveResearchAccess(id, deps({ getMemberWorkspaceId }))
      ).resolves.toEqual({ kind: 'not-found' });
      expect(getMemberWorkspaceId).not.toHaveBeenCalled();
    }
  );

  it('refuses a mismatched membership row before reading flags', async () => {
    const isResearchEnabled = vi.fn(async () => true);
    await expect(
      resolveResearchAccess(
        'internal',
        deps({ getMemberWorkspaceId: async () => 'other', isResearchEnabled })
      )
    ).resolves.toEqual({ kind: 'not-found' });
    expect(isResearchEnabled).not.toHaveBeenCalled();
  });

  it('allows root staff with research_app on', async () => {
    await expect(resolveResearchAccess('internal', deps())).resolves.toEqual({
      kind: 'allowed',
      userId: 'user-1',
      workspaceId: '00000000-0000-0000-0000-000000000000',
    });
  });

  it('asks a signed-out visitor to sign in before any workspace read', async () => {
    const getMemberWorkspaceId = vi.fn(
      async () => '00000000-0000-0000-0000-000000000000'
    );
    const isResearchEnabled = vi.fn(async () => true);
    await expect(
      resolveResearchAccess(
        'internal',
        deps({
          getUserId: async () => null,
          getMemberWorkspaceId,
          isResearchEnabled,
        })
      )
    ).resolves.toEqual({ kind: 'signed-out' });
    expect(getMemberWorkspaceId).not.toHaveBeenCalled();
    expect(isResearchEnabled).not.toHaveBeenCalled();
  });

  it('answers not-found when the flag is off', async () => {
    await expect(
      resolveResearchAccess(
        'internal',
        deps({ isResearchEnabled: async () => false })
      )
    ).resolves.toEqual({ kind: 'not-found' });
  });

  it('answers not-found for a non-member without reading the flag', async () => {
    const isResearchEnabled = vi.fn(async () => true);
    await expect(
      resolveResearchAccess(
        'other',
        deps({ getMemberWorkspaceId: async () => null, isResearchEnabled })
      )
    ).resolves.toEqual({ kind: 'not-found' });
    expect(isResearchEnabled).not.toHaveBeenCalled();
  });

  it('fails closed when the workspace or flag read throws', async () => {
    await expect(
      resolveResearchAccess(
        'internal',
        deps({
          getMemberWorkspaceId: async () => {
            throw new Error('db down');
          },
        })
      )
    ).resolves.toEqual({ kind: 'not-found' });
    await expect(
      resolveResearchAccess(
        'internal',
        deps({
          isResearchEnabled: async () => {
            throw new Error('db down');
          },
        })
      )
    ).resolves.toEqual({ kind: 'not-found' });
  });

  it('treats a truthy non-boolean flag value as off', async () => {
    await expect(
      resolveResearchAccess(
        'internal',
        deps({
          isResearchEnabled: async () => 'true' as unknown as boolean,
        })
      )
    ).resolves.toEqual({ kind: 'not-found' });
  });
});
