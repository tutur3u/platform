import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  cookies: vi.fn(),
  getAiStudioWorkspaceAccess: vi.fn(),
  getNavigationLinks: vi.fn(),
  getPendingWorkspaceInvitation: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  getTranslations: vi.fn(),
  getWorkspace: vi.fn(),
  headers: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
}));

vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: mocks.connection,
}));

vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  cookies: mocks.cookies,
  headers: mocks.headers,
}));

vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
}));

vi.mock('next-intl/server', () => ({
  getTranslations: mocks.getTranslations,
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));

vi.mock('@tuturuuu/satellite/notification-popover', () => ({
  default: () => null,
}));

vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: mocks.getPendingWorkspaceInvitation,
  SatelliteWorkspaceInvitationCard: (props: Record<string, unknown>) => props,
}));

vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: () => null,
  getSidebarCollapsedState: () => false,
  parseSidebarBehavior: () => 'expanded',
}));

vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: ({ children }: { children: unknown }) =>
    children,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: mocks.getWorkspace,
}));

vi.mock('@/context/sidebar-context', () => ({
  SidebarProvider: ({ children }: { children: unknown }) => children,
}));

vi.mock('@/lib/access', () => ({
  getAiStudioWorkspaceAccess: mocks.getAiStudioWorkspaceAccess,
}));

vi.mock('../navbar-actions', () => ({
  default: () => null,
}));

vi.mock('../user-nav', () => ({
  UserNav: () => null,
}));

vi.mock('./navigation', () => ({
  getNavigationLinks: mocks.getNavigationLinks,
}));

vi.mock('./structure', () => ({
  Structure: ({ children }: { children: unknown }) => children,
}));

import Layout from './layout';

describe('AI Studio workspace layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.headers.mockResolvedValue(new Headers());
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    mocks.getWorkspace.mockResolvedValue(null);
    mocks.getPendingWorkspaceInvitation.mockResolvedValue(null);
    mocks.getAiStudioWorkspaceAccess.mockResolvedValue(null);
    mocks.getNavigationLinks.mockResolvedValue([]);
    mocks.getTranslations.mockResolvedValue((key: string) => key);
  });

  it('redirects signed-out visitors to /login before returning JSX', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);

    await expect(
      Layout({ children: null, params: Promise.resolve({ wsId: 'personal' }) })
    ).rejects.toThrow('redirect:/login');
    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
  });

  it('redirects /playground to /personal/playground when no playground workspace exists', async () => {
    await expect(
      Layout({
        children: null,
        params: Promise.resolve({ wsId: 'playground' }),
      })
    ).rejects.toThrow('redirect:/personal/playground');
    expect(mocks.getPendingWorkspaceInvitation).not.toHaveBeenCalled();
  });

  it('redirects unknown unjoined workspaces to /personal instead of /dashboard', async () => {
    await expect(
      Layout({ children: null, params: Promise.resolve({ wsId: 'unknown' }) })
    ).rejects.toThrow('redirect:/personal');
  });

  it('returns notFound when personal itself is missing to prevent a redirect loop', async () => {
    await expect(
      Layout({ children: null, params: Promise.resolve({ wsId: 'personal' }) })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('redirects unpermitted non-personal workspaces to /personal and returns notFound for personal', async () => {
    mocks.getWorkspace.mockResolvedValue({
      id: 'ws-team-1',
      joined: true,
      name: 'Team',
      personal: false,
    });
    await expect(
      Layout({ children: null, params: Promise.resolve({ wsId: 'team' }) })
    ).rejects.toThrow('redirect:/personal');

    mocks.getWorkspace.mockResolvedValue({
      id: 'ws-personal-1',
      joined: true,
      name: 'Personal',
      personal: true,
    });
    await expect(
      Layout({ children: null, params: Promise.resolve({ wsId: 'personal' }) })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('renders pending workspace invitations with /personal decline target', async () => {
    const invitation = { workspace: { id: 'ws-invited-1', name: 'Invited' } };
    mocks.getPendingWorkspaceInvitation.mockResolvedValue(invitation);

    const element = await Layout({
      children: null,
      params: Promise.resolve({ wsId: 'ws-invited-1' }),
    });

    expect(element).toMatchObject({
      props: {
        afterDeclineHref: '/personal',
        invitation,
        workspaceHref: '/ws-invited-1',
      },
    });
  });

  it('renders the workspace shell when joined and access is granted', async () => {
    mocks.getWorkspace.mockResolvedValue({
      id: 'ws-personal-1',
      joined: true,
      name: 'Personal',
      personal: true,
    });
    mocks.getAiStudioWorkspaceAccess.mockResolvedValue({
      apiKeyCreationApproved: false,
      permissions: { containsPermission: () => true },
      policy: null,
    });

    const element = await Layout({
      children: 'child-content',
      params: Promise.resolve({ wsId: 'personal' }),
    });

    expect(element).toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});
