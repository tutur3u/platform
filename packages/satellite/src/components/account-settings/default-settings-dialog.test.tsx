import { cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { SettingsNavGroup } from '@tuturuuu/ui/custom/settings-dialog-shell';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSelectorProvider } from '../workspace-selector-context';
import { SatelliteDefaultSettingsDialog } from './default-settings-dialog';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/custom/settings-dialog-shell', () => ({
  SettingsDialogShell: ({
    children,
    navItems,
  }: {
    children: ReactNode;
    navItems: SettingsNavGroup[];
  }) => (
    <div>
      <ul data-testid="groups">
        {navItems.map((group) => (
          <li key={group.label}>{group.label}</li>
        ))}
      </ul>
      <ul data-testid="tabs">
        {navItems.flatMap((group) =>
          group.items.map((item) => <li key={item.name}>{item.name}</li>)
        )}
      </ul>
      {children}
    </div>
  ),
}));
vi.mock('@tuturuuu/ui/custom/settings/appearance-settings', () => ({
  AppearanceSettings: () => null,
}));
vi.mock('./account-settings-panel', () => ({
  SatelliteAccountSettingsPanel: () => null,
}));
vi.mock('../workspace-settings/workspace-settings-panels', () => ({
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
}));

const user = { email: 'ada@example.com', id: 'user-1' } as WorkspaceUser;

function renderDialog(
  defaultTab: string,
  workspaceId?: string,
  {
    extraTabs = false,
    personal = false,
  }: { extraTabs?: boolean; personal?: boolean } = {}
) {
  const dialog = (
    <SatelliteDefaultSettingsDialog
      accountTab={
        extraTabs
          ? {
              content: <div data-testid="account-extra">account extra</div>,
              description: 'Extra account tab',
              icon: () => null,
              label: 'Extra',
              name: 'account_extra',
            }
          : undefined
      }
      centralUrl="https://tuturuuu.com"
      defaultTab={defaultTab}
      sidebarTab={
        extraTabs
          ? {
              content: <div data-testid="sidebar-tab">sidebar</div>,
              description: 'Sidebar settings',
              label: 'Sidebar',
            }
          : undefined
      }
      user={user}
    />
  );

  return render(
    workspaceId ? (
      <WorkspaceSelectorProvider
        visible
        workspace={{ id: workspaceId, personal }}
      >
        {dialog}
      </WorkspaceSelectorProvider>
    ) : (
      dialog
    )
  );
}

function tabNames() {
  return Array.from(
    screen.getByTestId('tabs').querySelectorAll('li'),
    (item) => item.textContent
  );
}

function groupLabels() {
  return Array.from(
    screen.getByTestId('groups').querySelectorAll('li'),
    (item) => item.textContent
  );
}

afterEach(cleanup);

describe('SatelliteDefaultSettingsDialog', () => {
  it('lists the current workspace group before the account group', () => {
    renderDialog('profile', 'ws-1');

    expect(groupLabels()).toEqual([
      'satellite-workspace-settings.title',
      'satellite-account-settings.title',
      'satellite-account-settings.preferences',
    ]);
    expect(screen.queryByTestId('workspace-panel')).toBeNull();
  });

  it('renders the shared workspace panel for a workspace tab', async () => {
    renderDialog('workspace_members', 'ws-1');

    expect((await screen.findByTestId('workspace-panel')).textContent).toBe(
      'workspace_members:ws-1'
    );
  });

  it('omits the workspace group outside a workspace sidebar', () => {
    renderDialog('profile');

    expect(groupLabels()).toEqual([
      'satellite-account-settings.title',
      'satellite-account-settings.preferences',
    ]);
  });

  it('keeps Members out of a personal workspace, even by deep link', async () => {
    renderDialog('workspace_members', 'ws-personal', { personal: true });

    expect(tabNames()).toEqual(
      expect.arrayContaining(['workspace_general', 'workspace_billing'])
    );
    expect(tabNames()).not.toContain('workspace_members');
    // Let any lazy panel resolve before asserting it never mounted.
    await Promise.resolve();
    expect(screen.queryByTestId('workspace-panel')).toBeNull();
  });

  it('treats the personal slug as owner-only', () => {
    renderDialog('profile', 'personal');

    expect(tabNames()).not.toContain('workspace_members');
  });

  it('still renders General for a personal workspace', async () => {
    renderDialog('workspace_general', 'ws-personal', { personal: true });

    expect((await screen.findByTestId('workspace-panel')).textContent).toBe(
      'workspace_general:ws-personal'
    );
  });

  it('keeps the account and sidebar tabs main added', () => {
    renderDialog('sidebar', 'ws-1', { extraTabs: true });

    const names = tabNames();
    expect(names.slice(0, 3)).toEqual([
      'workspace_general',
      'workspace_members',
      'workspace_billing',
    ]);
    expect(names.slice(-2)).toEqual(['appearance', 'sidebar']);
    expect(names).toContain('account_extra');
    expect(screen.getByTestId('sidebar-tab')).toBeTruthy();
    expect(screen.queryByTestId('workspace-panel')).toBeNull();
  });
});
