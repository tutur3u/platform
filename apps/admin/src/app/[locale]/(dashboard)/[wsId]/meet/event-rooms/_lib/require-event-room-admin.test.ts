import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforce: vi.fn(),
  getPermissions: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('../../../enforce-infrastructure-root', () => ({
  enforceInfrastructureRootWorkspace: mocks.enforce,
}));

import { requireEventRoomAdmin } from './require-event-room-admin';

function permissions(granted: string[]) {
  return {
    withoutPermission: (permission: string) => !granted.includes(permission),
  };
}

describe('requireEventRoomAdmin', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lets a platform admin through', async () => {
    mocks.getPermissions.mockResolvedValue(permissions(['admin']));
    await expect(requireEventRoomAdmin('internal')).resolves.toBeUndefined();
    expect(mocks.enforce).toHaveBeenCalledWith('internal');
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an infrastructure viewer without admin',
      permissions(['view_infrastructure']),
    ],
    ['a caller without permissions', null],
  ])('renders not-found for %s', async (_label, granted) => {
    mocks.getPermissions.mockResolvedValue(granted);
    await expect(requireEventRoomAdmin('internal')).rejects.toMatchObject({
      message: 'NEXT_NOT_FOUND',
    });
  });

  it('stops before the permission read when the root gate refuses', async () => {
    mocks.enforce.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    await expect(requireEventRoomAdmin('internal')).rejects.toMatchObject({
      message: 'NEXT_NOT_FOUND',
    });
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });
});
