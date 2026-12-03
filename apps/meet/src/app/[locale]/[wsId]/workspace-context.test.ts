import { afterEach, expect, it, vi } from 'vitest';

const { verify } = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: vi.fn(),
  verifyWorkspaceMembershipType: verify,
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));

import { getMeetWorkspaceMemberAccess } from './workspace-context';

afterEach(() => verify.mockReset());

it('opens workspace pages for MEMBER rows only', async () => {
  verify.mockResolvedValueOnce({ ok: true, membershipType: 'MEMBER' });
  expect(await getMeetWorkspaceMemberAccess('ws', 'user')).toBe(true);
  expect(verify).toHaveBeenCalledWith(
    expect.objectContaining({ wsId: 'ws', userId: 'user', requiredType: 'ANY' })
  );

  verify.mockResolvedValueOnce({ ok: true, membershipType: 'GUEST' });
  expect(await getMeetWorkspaceMemberAccess('ws', 'user')).toBe(false);

  verify.mockResolvedValueOnce({ ok: false, error: 'membership_missing' });
  expect(await getMeetWorkspaceMemberAccess('ws', 'user')).toBe(false);

  verify.mockRejectedValueOnce(new Error('down'));
  expect(await getMeetWorkspaceMemberAccess('ws', 'user')).toBe(false);
});
