// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { SettingsNavGroup } from '@tuturuuu/ui/custom/settings-dialog-shell';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsDialog } from './settings-dialog';

type NavigationModule = typeof import('@tuturuuu/satellite/workspace-settings');

const { navigationPath } = vi.hoisted(() => ({
  navigationPath:
    '../../../../../packages/satellite/src/components/workspace-settings/navigation',
}));

vi.mock('@tuturuuu/satellite/workspace-settings', async () => {
  // The real navigation helpers, so the owner-only rule is exercised here.
  const navigation = await vi.importActual<NavigationModule>(navigationPath);

  return {
    createWorkspaceSettingsNavGroup: navigation.createWorkspaceSettingsNavGroup,
    isWorkspaceSettingsTab: navigation.isWorkspaceSettingsTab,
    SatelliteWorkspaceSettingsPanel: ({
      activeTab,
      wsId,
    }: {
      activeTab: string;
      wsId: string;
    }) => (
      <div data-testid="workspace-panel">
        {activeTab}:{wsId}
      </div>
    ),
    SettingsWorkspaceBreadcrumb: () => (
      <span data-testid="workspace-breadcrumb" />
    ),
  };
});
vi.mock('@tuturuuu/satellite/account-settings', () => ({
  createAccountSettingsNavGroup: () => ({ items: [], label: 'Account' }),
  SatelliteAccountSettingsPanel: () => null,
}));
vi.mock('@tuturuuu/ui/custom/settings/appearance-settings', () => ({
  AppearanceSettings: () => null,
}));
vi.mock('@tuturuuu/ui/custom/settings/sidebar-settings', () => ({
  default: () => null,
}));
vi.mock('@/context/sidebar-context', () => ({ useSidebar: () => ({}) }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/custom/settings-dialog-shell', () => ({
  SettingsDialogShell: ({
    activeGroupBreadcrumb,
    children,
    navItems,
  }: {
    activeGroupBreadcrumb?: ReactNode;
    children: ReactNode;
    navItems: SettingsNavGroup[];
  }) => (
    <div>
      <ul data-testid="tabs">
        {navItems.flatMap((group) =>
          group.items.map((item) => <li key={item.name}>{item.name}</li>)
        )}
      </ul>
      <ul data-testid="groups">
        {navItems.map((group) => (
          <li key={group.label}>{group.label}</li>
        ))}
      </ul>
      {activeGroupBreadcrumb}
      {children}
    </div>
  ),
}));

const user = { email: 'ada@example.com', id: 'user-1' } as WorkspaceUser;

function listText(testId: string) {
  return Array.from(
    screen.getByTestId(testId).querySelectorAll('li'),
    (item) => item.textContent
  );
}

afterEach(cleanup);

describe('Git SettingsDialog', () => {
  it('adds the workspace group with localized preferences on workspace routes', () => {
    render(
      <SettingsDialog
        centralUrl="https://tuturuuu.com"
        defaultTab="workspace_general"
        user={user}
        wsId="ws-root"
      />
    );

    expect(listText('groups')).toEqual([
      'satellite-workspace-settings.title',
      'Account',
      'settings.preferences.title',
    ]);
    expect(listText('tabs')).toEqual([
      'workspace_general',
      'workspace_members',
      'workspace_billing',
      'appearance',
      'sidebar',
    ]);
    expect(screen.getByTestId('workspace-panel').textContent).toBe(
      'workspace_general:ws-root'
    );
    expect(screen.getByTestId('workspace-breadcrumb')).toBeTruthy();
  });

  it('keeps repository routes to account and preferences', () => {
    render(
      <SettingsDialog
        centralUrl="https://tuturuuu.com"
        defaultTab="workspace_general"
        user={user}
      />
    );

    expect(listText('groups')).toEqual([
      'Account',
      'settings.preferences.title',
    ]);
    expect(screen.queryByTestId('workspace-panel')).toBeNull();
    expect(screen.queryByTestId('workspace-breadcrumb')).toBeNull();
  });

  it('never offers Members for a personal workspace', () => {
    render(
      <SettingsDialog
        centralUrl="https://tuturuuu.com"
        defaultTab="workspace_members"
        user={user}
        wsId="personal"
      />
    );

    expect(listText('tabs')).not.toContain('workspace_members');
    expect(screen.queryByTestId('workspace-panel')).toBeNull();
  });
});
