import { describe, expect, it, vi } from 'vitest';
import {
  canManageResearchSettings,
  chooseLandingWorkspace,
  LANDING_CANDIDATE_LIMIT,
  parseLastWorkspace,
} from './landing';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';

describe('chooseLandingWorkspace', () => {
  it('prefers the last-used workspace while it still has Research', async () => {
    await expect(
      chooseLandingWorkspace({
        lastUsed: C,
        memberWorkspaceIds: [A, B, C],
        isAllowed: async () => true,
      })
    ).resolves.toBe(C);
  });

  it('falls back to the first member workspace with Research on', async () => {
    const isAllowed = vi.fn(async (id: string) => id === B);
    await expect(
      chooseLandingWorkspace({
        lastUsed: C,
        memberWorkspaceIds: [A, B, C],
        isAllowed,
      })
    ).resolves.toBe(B);
    expect(isAllowed.mock.calls.map(([id]) => id)).toEqual([C, A, B]);
  });

  it('lands nowhere when no workspace has Research', async () => {
    await expect(
      chooseLandingWorkspace({
        lastUsed: null,
        memberWorkspaceIds: [A, B],
        isAllowed: async () => false,
      })
    ).resolves.toBeNull();
  });

  it('treats a failed or non-boolean check as denied', async () => {
    await expect(
      chooseLandingWorkspace({
        lastUsed: A,
        memberWorkspaceIds: [B],
        isAllowed: async (id) => {
          if (id === A) throw new Error('db down');
          return 'yes' as unknown as boolean;
        },
      })
    ).resolves.toBeNull();
  });

  it(`checks at most ${LANDING_CANDIDATE_LIMIT} workspaces`, async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `ws-${i}`);
    const isAllowed = vi.fn(async () => false);
    await chooseLandingWorkspace({
      lastUsed: 'ws-0',
      memberWorkspaceIds: ids,
      isAllowed,
    });
    expect(isAllowed).toHaveBeenCalledTimes(LANDING_CANDIDATE_LIMIT);
  });
});

describe('parseLastWorkspace', () => {
  it('accepts only a workspace id', () => {
    expect(parseLastWorkspace(A.toUpperCase())).toBe(A);
    expect(parseLastWorkspace('internal')).toBeNull();
    expect(parseLastWorkspace('../x')).toBeNull();
    expect(parseLastWorkspace(undefined)).toBeNull();
  });
});

describe('canManageResearchSettings', () => {
  it('lets admins and settings managers edit, never plain members', () => {
    expect(canManageResearchSettings((p) => p === 'admin')).toBe(true);
    expect(
      canManageResearchSettings((p) => p === 'manage_workspace_settings')
    ).toBe(true);
    expect(canManageResearchSettings(() => false)).toBe(false);
  });
});
