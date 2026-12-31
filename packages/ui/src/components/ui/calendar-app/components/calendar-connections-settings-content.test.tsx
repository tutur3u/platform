import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalendarConnectionsSettingsContent } from './calendar-connections-settings-content';
import type { CalendarConnectionsManagerState } from './use-calendar-connections-manager';

vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span>{alt}</span>,
}));
vi.mock('./calendar-sync-recovery', () => ({
  CalendarSyncRecovery: () => null,
}));
vi.mock('./calendar-sync-settings-panel', () => ({
  CalendarSyncSettingsPanel: () => null,
}));

const mutation = () => ({ mutate: vi.fn(), isPending: false });

function settingsState(calendarsReadOnly: boolean, own: string[] = []) {
  return {
    accounts: [],
    calendarsByAccount: {},
    calendarsReadOnly,
    createCalendarMutation: mutation(),
    customCalendars: [
      { id: 'custom-1', name: 'Team', color: 'RED', is_enabled: true },
    ],
    defaultSourceMutation: mutation(),
    deleteCalendarMutation: mutation(),
    disconnectMutation: mutation(),
    expandedAccounts: new Set<string>(),
    getCalendarColor: () => 'currentColor',
    googleAuthMutation: mutation(),
    microsoftAuthMutation: mutation(),
    newCalendarName: '',
    ownCalendarIds: new Set(own),
    providerAccountStatuses: {},
    resetCalendarDataMutation: mutation(),
    setNewCalendarName: vi.fn(),
    setShowCreateCalendarDialog: vi.fn(),
    showCreateCalendarDialog: false,
    syncPreferencesMutation: mutation(),
    systemCalendars: [
      {
        id: 'system-1',
        name: 'Primary',
        calendar_type: 'primary',
        color: 'BLUE',
        is_enabled: true,
      },
    ],
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${Object.values(values).join(',')}` : key,
    togglingIds: new Set<string>(),
    togglingTuturuuuIds: new Set<string>(),
    toggleWorkspaceCalendarMutation: mutation(),
    updateConnectionSyncSettingsMutation: mutation(),
  } as unknown as CalendarConnectionsManagerState;
}

const DELETE_NAME = 'calendar_delete_confirm_title:Team';

afterEach(() => cleanup());

describe('CalendarConnectionsSettingsContent workspace calendars', () => {
  it('asks for confirmation before deleting a calendar', () => {
    const state = settingsState(false);
    render(<CalendarConnectionsSettingsContent state={state} />);
    fireEvent.click(screen.getByRole('button', { name: DELETE_NAME }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain(DELETE_NAME);
    expect(dialog.textContent).toContain('calendar_delete_confirm_desc');
    expect(state.deleteCalendarMutation.mutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'calendar_delete' }));
    expect(state.deleteCalendarMutation.mutate).toHaveBeenCalledWith(
      'custom-1'
    );
  });

  it('keeps the calendar when the confirmation is cancelled', () => {
    const state = settingsState(false);
    render(<CalendarConnectionsSettingsContent state={state} />);
    fireEvent.click(screen.getByRole('button', { name: DELETE_NAME }));
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(state.deleteCalendarMutation.mutate).not.toHaveBeenCalled();
  });

  it('offers every control with the calendar permission', () => {
    render(<CalendarConnectionsSettingsContent state={settingsState(false)} />);

    expect(screen.getByRole('button', { name: 'new' })).toBeEnabled();
    expect(screen.getByRole('button', { name: DELETE_NAME })).toBeEnabled();
    for (const toggle of screen.getAllByRole('switch'))
      expect(toggle).toBeEnabled();
    expect(screen.queryByText('calendar_manage_required')).toBeNull();
  });

  it('disables the controls and says why without the permission', () => {
    render(<CalendarConnectionsSettingsContent state={settingsState(true)} />);

    expect(screen.getByRole('button', { name: 'new' })).toBeDisabled();
    expect(screen.getByRole('button', { name: DELETE_NAME })).toBeDisabled();
    const toggles = screen.getAllByRole('switch');
    expect(toggles).toHaveLength(2);
    for (const toggle of toggles) expect(toggle).toBeDisabled();
    expect(screen.getAllByText('calendar_manage_required')).toHaveLength(1);
  });

  it('lets a person hide their own calendar, but not delete it', () => {
    const state = settingsState(true, ['custom-1']);
    render(<CalendarConnectionsSettingsContent state={state} />);

    expect(screen.getByRole('button', { name: DELETE_NAME })).toBeDisabled();
    const [builtIn, own] = screen.getAllByRole('switch');
    expect(builtIn).toBeDisabled();
    expect(own).toBeEnabled();
    fireEvent.click(own!);
    expect(state.toggleWorkspaceCalendarMutation.mutate).toHaveBeenCalledWith({
      id: 'custom-1',
      is_enabled: false,
    });
  });
});

describe('CalendarConnectionsSettingsContent default calendar', () => {
  const own = {
    id: 'tuturuuu:own',
    provider: 'tuturuuu',
    label: 'Own calendar',
    color: null,
  };
  function renderDefault(defaultUnavailable?: true) {
    const state = {
      ...settingsState(false),
      defaultSourceData: {
        defaultSource: own,
        options: [own],
        defaultUnavailable,
      },
    } as unknown as CalendarConnectionsManagerState;
    render(<CalendarConnectionsSettingsContent state={state} />);
  }

  it('asks for another calendar when the default is gone', () => {
    renderDefault(true);
    expect(screen.getByText('default_calendar_unavailable')).toBeVisible();
    expect(screen.getByRole('combobox').textContent).toBe(
      'choose_default_calendar'
    );
  });

  it('shows a default that works', () => {
    renderDefault();
    expect(screen.queryByText('default_calendar_unavailable')).toBeNull();
    expect(screen.getByRole('combobox').textContent).toContain('Own calendar');
  });
});
