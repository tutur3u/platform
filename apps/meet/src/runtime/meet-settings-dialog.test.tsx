// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { type ReactNode, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/custom/settings/appearance-settings', () => ({
  AppearanceSettings: () => <div data-testid="appearance-panel" />,
}));

vi.mock('./sidebar-settings', () => ({
  MeetSidebarSettings: () => <div data-testid="sidebar-panel" />,
}));

vi.mock('./mira-settings', () => ({
  MiraSettings: ({ accountId }: { accountId: string }) => (
    <div data-testid="mira-panel">{accountId}</div>
  ),
}));

vi.mock(
  '@tuturuuu/meet-core/features/workspace-settings/workspace-meet-settings-page',
  () => ({
    WorkspaceMeetSettingsPanel: ({ wsId }: { wsId: string }) => (
      <div data-testid="meet-defaults-panel">{wsId}</div>
    ),
  })
);

vi.mock('@tuturuuu/satellite/account-settings', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@tuturuuu/satellite/account-settings')
    >();
  return {
    ...actual,
    SatelliteAccountSettingsPanel: ({ activeTab }: { activeTab: string }) =>
      activeTab === 'profile' ? <div data-testid="profile-panel" /> : null,
  };
});

vi.mock('@tuturuuu/ui/custom/settings-dialog-shell', () => ({
  SettingsDialogShell: ({
    activeTab,
    children,
    navItems,
    onActiveTabChange,
  }: {
    activeTab: string;
    children: ReactNode;
    navItems: Array<{
      label: string;
      items: Array<{
        label: string;
        name: string;
      }>;
    }>;
    onActiveTabChange: (tab: string) => void;
  }) => (
    <div data-active-tab={activeTab} data-testid="settings-shell">
      <nav>
        {navItems.map((group) => (
          <section key={group.label}>
            <h2>{group.label}</h2>
            {group.items.map((item) => (
              <button
                key={item.name}
                type="button"
                onClick={() => onActiveTabChange(item.name)}
              >
                {item.label}
              </button>
            ))}
          </section>
        ))}
      </nav>
      <main>
        <Suspense fallback={null}>{children}</Suspense>
      </main>
    </div>
  ),
}));

import { MeetSettingsDialog } from './meet-settings-dialog';
import { MEET_DEFAULTS_SETTINGS_TAB } from './meet-settings-tab';

const user = {
  display_name: 'Phuc',
  email: 'phuc@example.com',
  id: 'user-1',
} as WorkspaceUser;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('MeetSettingsDialog', () => {
  it('shows workspace meeting defaults in the Meet group for managers alongside account and preference tabs', async () => {
    render(
      <MeetSettingsDialog
        accountId="user-1"
        canManageMeetSettings
        centralUrl="https://tuturuuu.com"
        user={user}
        wsId="ws-1"
      />
    );

    expect(
      screen.getByRole('heading', { name: 'command_launcher.app_names.meet' })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'meet.workspace_settings.title' })
    ).toBeTruthy();
    expect((await screen.findByTestId('meet-defaults-panel')).textContent).toBe(
      'ws-1'
    );

    for (const tab of ['profile', 'accounts', 'security', 'sessions']) {
      expect(
        screen.getByRole('button', {
          name: `satellite-account-settings.${tab}`,
        })
      ).toBeTruthy();
    }

    fireEvent.click(
      screen.getByRole('button', { name: 'meet.mira_adults.settings_tab' })
    );
    expect(screen.getByTestId('mira-panel').textContent).toBe('user-1');

    fireEvent.click(
      screen.getByRole('button', { name: 'settings.preferences.sidebar' })
    );
    expect(screen.getByTestId('sidebar-panel')).toBeTruthy();
  });

  it('hides meeting defaults and falls back to profile for non-managers', () => {
    render(
      <MeetSettingsDialog
        accountId="user-1"
        canManageMeetSettings={false}
        centralUrl="https://tuturuuu.com"
        defaultTab={MEET_DEFAULTS_SETTINGS_TAB}
        user={user}
        wsId="ws-1"
      />
    );

    expect(
      screen.queryByRole('button', { name: 'meet.workspace_settings.title' })
    ).toBeNull();
    expect(screen.queryByTestId('meet-defaults-panel')).toBeNull();
    expect(
      screen.getByTestId('settings-shell').getAttribute('data-active-tab')
    ).toBe('profile');
    expect(screen.getByTestId('profile-panel')).toBeTruthy();
  });

  it('opens directly on an explicit account tab such as Mira', () => {
    render(
      <MeetSettingsDialog
        accountId="user-1"
        canManageMeetSettings
        centralUrl="https://tuturuuu.com"
        defaultTab="mira"
        user={user}
        wsId="ws-1"
      />
    );

    expect(screen.getByTestId('mira-panel').textContent).toBe('user-1');
    expect(screen.queryByTestId('meet-defaults-panel')).toBeNull();
  });
});
