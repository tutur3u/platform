// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { getWorkspaceMock } = vi.hoisted(() => ({
  getWorkspaceMock: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/workspace-settings', () => ({
  createWorkspaceSettingsNavGroup: () => ({ label: 'Workspace', items: [] }),
  SatelliteProfileSettingsPanel: () => null,
  SatelliteWorkspaceSettingsPanel: () => null,
  SettingsWorkspaceBreadcrumb: () => null,
}));
vi.mock('@tuturuuu/ui/custom/settings/keyboard-shortcuts-settings', () => ({
  KeyboardShortcutsSettings: () => null,
}));
vi.mock('@/context/sidebar-context', () => ({ useSidebar: () => ({}) }));
vi.mock('./calendar/calendar-settings-content', () => ({
  CalendarSettingsContent: () => null,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/internal-api/calendar', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/calendar')>()),
  listWorkspaceCalendars: async () => ({ calendars: [] }),
}));

vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: getWorkspaceMock,
}));

vi.mock(
  '@tuturuuu/ui/calendar-app/components/calendar-connections-unified',
  () => ({
    default: function Manager({
      wsId,
      variant,
    }: {
      wsId: string;
      variant?: string;
    }) {
      const { updateCalendarConnection } = useCalendarSync();
      return (
        <div
          data-testid="calendar-connections-manager"
          data-variant={variant ?? 'compact'}
        >
          <span>{wsId}</span>
          <Connections label="settings" />
          <button
            onClick={() => updateCalendarConnection('connection-2', true)}
            type="button"
          >
            switch on
          </button>
        </div>
      );
    },
  })
);

vi.mock('@tuturuuu/ui/custom/settings/appearance-settings', () => ({
  AppearanceSettings: () => <div>appearance</div>,
}));

vi.mock('@tuturuuu/ui/custom/settings/lunar-calendar-settings', () => ({
  LunarCalendarSettings: () => <div>lunar calendar</div>,
}));

vi.mock('@tuturuuu/ui/custom/settings/calendar-default-view-settings', () => ({
  CalendarDefaultViewSettings: () => <div>default view</div>,
}));

vi.mock('@tuturuuu/ui/custom/settings/sidebar-settings', () => ({
  default: () => <div>sidebar settings</div>,
}));

vi.mock('@tuturuuu/ui/custom/settings-dialog-shell', () => ({
  SettingsDialogShell: ({
    children,
    navItems,
    onActiveTabChange,
  }: {
    children: ReactNode;
    navItems: Array<{
      items: Array<{
        label: string;
        name: string;
      }>;
    }>;
    onActiveTabChange: (tab: string) => void;
  }) => (
    <div>
      <nav>
        {navItems.flatMap((group) =>
          group.items.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => onActiveTabChange(item.name)}
            >
              {item.label}
            </button>
          ))
        )}
      </nav>
      <main>{children}</main>
    </div>
  ),
}));

vi.mock('@tuturuuu/ui/custom/settings-item-tab', () => ({
  SettingItemTab: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock('@tuturuuu/ui/hooks/use-user-config', () => ({
  useUserBooleanConfig: () => ({ value: true }),
}));

import {
  type CalendarConnection,
  CalendarSyncProvider,
  useCalendarSync,
} from '@tuturuuu/ui/hooks/use-calendar-sync';
import { SettingsDialog } from './settings-dialog';

const connections: CalendarConnection[] = [
  ['connection-1', 'Family', true] as const,
  ['connection-2', 'Work', false] as const,
].map(([id, calendar_name, is_enabled]) => ({
  id,
  ws_id: 'workspace-1',
  calendar_id: `${calendar_name}@example.com`,
  calendar_name,
  color: null,
  is_enabled,
}));

/** The calendars that are on, as this part of the page knows them. */
function Connections({ label }: { label: string }) {
  const { calendarConnections } = useCalendarSync();
  return (
    <output aria-label={label}>
      {calendarConnections
        .filter((connection) => connection.is_enabled)
        .map((connection) => connection.calendar_name)
        .join(', ')}
    </output>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderSettingsDialog(wsId = 'workspace-1') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <CalendarSyncProvider
        initialCalendarConnections={connections}
        wsId="workspace-1"
      >
        <Connections label="sidebar" />
        <SettingsDialog
          centralUrl="https://tuturuuu.com"
          wsId={wsId}
          user={
            {
              display_name: 'Ada',
              email: 'ada@example.com',
              id: 'user-1',
            } as WorkspaceUser
          }
        />
      </CalendarSyncProvider>
    </QueryClientProvider>
  );
}

describe('Calendar settings dialog', () => {
  it('includes the shared account tabs', () => {
    getWorkspaceMock.mockResolvedValue({ id: 'workspace-1' });

    renderSettingsDialog();

    for (const tab of ['profile', 'accounts', 'security', 'sessions']) {
      expect(
        screen.getAllByText(`satellite-account-settings.${tab}`).length
      ).toBeGreaterThan(0);
    }
  });

  it('shows lunar settings and the integrations tab', () => {
    getWorkspaceMock.mockResolvedValue({ id: 'workspace-1' });

    renderSettingsDialog();

    expect(screen.getByText('default view')).toBeTruthy();
    expect(screen.getByText('lunar calendar')).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: 'settings.calendar.integrations',
      })
    ).toBeTruthy();
  });

  it('shows the calendar integrations tab and mounts the connections manager', async () => {
    getWorkspaceMock.mockResolvedValue({ id: 'workspace-1' });

    renderSettingsDialog();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'settings.calendar.integrations',
      })
    );

    const manager = await screen.findByTestId('calendar-connections-manager');
    expect(manager.textContent).toContain('workspace-1');
    expect(manager.getAttribute('data-variant')).toBe('settings');
  });

  it('shows the same calendars as the sidebar, also after a change', async () => {
    getWorkspaceMock.mockResolvedValue({ id: 'workspace-1' });
    renderSettingsDialog();
    fireEvent.click(
      screen.getByRole('button', { name: 'settings.calendar.integrations' })
    );
    const settings = await screen.findByLabelText('settings');
    const sidebar = screen.getByLabelText('sidebar');
    expect(settings.textContent).toBe('Family');
    expect(sidebar.textContent).toBe('Family');
    fireEvent.click(screen.getByRole('button', { name: 'switch on' }));
    expect(settings.textContent).toBe('Family, Work');
    expect(sidebar.textContent).toBe('Family, Work');
  });

  it('waits for the personal alias resolution before mounting UUID-only calendar consumers', async () => {
    let resolveWorkspace!: (value: { id: string }) => void;
    getWorkspaceMock.mockReturnValue(
      new Promise((resolve) => {
        resolveWorkspace = resolve;
      })
    );
    renderSettingsDialog('personal');
    fireEvent.click(
      screen.getByRole('button', { name: 'settings.calendar.integrations' })
    );
    expect(screen.queryByTestId('calendar-connections-manager')).toBeNull();
    resolveWorkspace({ id: 'resolved-personal-workspace' });
    const manager = await screen.findByTestId('calendar-connections-manager');
    expect(manager.textContent).toContain('resolved-personal-workspace');
  });

  it('does not issue calendar requests when workspace resolution fails', async () => {
    getWorkspaceMock.mockRejectedValue(new Error('Workspace unavailable'));
    renderSettingsDialog('personal');
    fireEvent.click(
      screen.getByRole('button', { name: 'settings.calendar.integrations' })
    );
    await waitFor(() =>
      expect(getWorkspaceMock).toHaveBeenCalledWith('personal')
    );
    expect(screen.queryByTestId('calendar-connections-manager')).toBeNull();
  });
});
