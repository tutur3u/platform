// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSatelliteAppSessionUserMock = vi.fn();
const getWorkspaceMock = vi.fn();
const getPermissionsMock = vi.fn();
const createAdminClientMock = vi.fn();

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: (...args: unknown[]) =>
    getSatelliteAppSessionUserMock(...args),
}));

vi.mock('@tuturuuu/start-bridge/request-context/reader', () => ({
  createRequestLocal: () => ({
    get: () => undefined,
    set: () => undefined,
  }),
  maybeBridgeRequest: () => false,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: (...args: unknown[]) => getWorkspaceMock(...args),
  getPermissions: (...args: unknown[]) => getPermissionsMock(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => createAdminClientMock(...args),
}));

import {
  getAppWorkspace,
  getAppWorkspacePermissions,
  getWorkspaceActor,
  getWorkspaceCurrentUser,
} from './workspace';

describe('workspace satellite-auth helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves the verified actor with targetApp "workspace"', async () => {
    const actor = { id: 'user-1', email: 'qa@tuturuuu.com' };
    getSatelliteAppSessionUserMock.mockResolvedValue(actor);

    await expect(getWorkspaceActor()).resolves.toEqual(actor);
    expect(getSatelliteAppSessionUserMock).toHaveBeenCalledWith('workspace');
  });

  it('threads the verified actor into getWorkspace and getPermissions', async () => {
    const actor = { id: 'user-1', email: 'qa@tuturuuu.com' };
    getSatelliteAppSessionUserMock.mockResolvedValue(actor);
    getWorkspaceMock.mockResolvedValue({ id: 'ws-1', personal: true });
    getPermissionsMock.mockResolvedValue({ wsId: 'ws-1' });

    await expect(getAppWorkspace('personal')).resolves.toEqual({
      id: 'ws-1',
      personal: true,
    });
    expect(getWorkspaceMock).toHaveBeenCalledWith('personal', {
      useAdmin: true,
      user: actor,
    });

    await expect(getAppWorkspacePermissions('ws-1')).resolves.toEqual({
      wsId: 'ws-1',
    });
    expect(getPermissionsMock).toHaveBeenCalledWith({
      user: actor,
      wsId: 'ws-1',
    });
  });

  it('returns null without querying when unauthenticated', async () => {
    getSatelliteAppSessionUserMock.mockResolvedValue(null);

    await expect(getAppWorkspace('personal')).resolves.toBeNull();
    await expect(getAppWorkspacePermissions('ws-1')).resolves.toBeNull();
    await expect(getWorkspaceCurrentUser()).resolves.toBeNull();
    expect(getWorkspaceMock).not.toHaveBeenCalled();
    expect(getPermissionsMock).not.toHaveBeenCalled();
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });
});
