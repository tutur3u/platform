import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Layout from './layout';

const mocks = vi.hoisted(() => ({
  containsPermission: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  getWorkspace: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));
vi.mock('@tuturuuu/satellite/notification-popover', () => ({
  default: () => null,
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: () => undefined,
  getSidebarCollapsedState: () => false,
  parseSidebarBehavior: () => 'expanded',
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: mocks.containsPermission,
  }),
  getWorkspace: mocks.getWorkspace,
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  cookies: async () => ({}),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: async () => undefined,
}));
vi.mock('@/app/[locale]/navbar-actions', () => ({ default: () => null }));
vi.mock('@/app/[locale]/user-nav', () => ({ UserNav: () => null }));
vi.mock('@/context/sidebar-context', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./navigation', () => ({ getNavigationLinks: async () => [] }));
vi.mock('./structure', () => ({
  Structure: ({ children }: { children: ReactNode }) => children,
}));

const open = () =>
  Layout({
    children: 'settings',
    params: Promise.resolve({ wsId: 'internal' }),
  });

// A layout that only throws while streaming would resolve here instead.
describe('Git settings layout', () => {
  beforeEach(() => {
    mocks.containsPermission.mockReset().mockReturnValue(true);
    mocks.getSatelliteAppSessionUser
      .mockReset()
      .mockResolvedValue({ id: 'user-1' });
    mocks.getWorkspace
      .mockReset()
      .mockResolvedValue({ id: ROOT_WORKSPACE_ID, joined: true });
  });

  it('sends a signed-out visitor to sign in', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);
    await expect(open()).rejects.toThrow('redirect:/login');
  });

  it.each([null, { id: ROOT_WORKSPACE_ID, joined: false }])(
    'sends an account outside the workspace to the public repository',
    async (workspace) => {
      mocks.getWorkspace.mockResolvedValue(workspace);
      await expect(open()).rejects.toThrow('redirect:/tutur3u/platform');
    }
  );

  it('sends another workspace to the internal one', async () => {
    mocks.getWorkspace.mockResolvedValue({ id: 'other', joined: true });
    await expect(open()).rejects.toThrow('redirect:/-/internal/repositories');
  });

  it('sends a member without the permission to the public repository', async () => {
    mocks.containsPermission.mockReturnValue(false);
    await expect(open()).rejects.toThrow('redirect:/tutur3u/platform');
    expect(mocks.containsPermission).toHaveBeenCalledWith(
      'manage_git_repositories'
    );
  });

  it('opens for a member with the permission', async () => {
    await expect(open()).resolves.toBeTruthy();
  });
});
