import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserProfile = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/users', () => ({ getCurrentUserProfile }));

import { getSharedCurrentUserProfile } from '../shared-current-user-profile';

describe('getSharedCurrentUserProfile', () => {
  beforeEach(() => {
    getCurrentUserProfile.mockReset();
  });

  it('shares a running request and asks again once it settled', async () => {
    getCurrentUserProfile
      .mockResolvedValueOnce({ id: 'first' })
      .mockResolvedValueOnce({ id: 'second' });
    await expect(
      Promise.all([
        getSharedCurrentUserProfile(),
        getSharedCurrentUserProfile(),
      ])
    ).resolves.toEqual([{ id: 'first' }, { id: 'first' }]);
    expect(getCurrentUserProfile).toHaveBeenCalledOnce();
    await expect(getSharedCurrentUserProfile()).resolves.toEqual({
      id: 'second',
    });
  });

  it('does not keep a failure', async () => {
    getCurrentUserProfile
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ id: 'user-1' });
    await expect(getSharedCurrentUserProfile()).rejects.toThrow('offline');
    await expect(getSharedCurrentUserProfile()).resolves.toEqual({
      id: 'user-1',
    });
  });
});
