import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CalendarListPanel,
  type CalendarListPanelState,
} from './calendar-list-panel';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
  useFormatter: () => ({ relativeTime: () => '2 minutes ago' }),
}));
vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span>{alt}</span>,
}));

// Radix popper content measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const mutation = () => ({ mutate: vi.fn(), isPending: false });

const account = {
  id: 'account-1',
  provider: 'google' as const,
  account_email: 'a@example.com',
  account_name: null,
  is_active: true,
  created_at: '2026-11-01T00:00:00Z',
  expires_at: null,
};

const holidays = {
  id: 'connection-holidays',
  accessRole: 'reader',
  accountId: 'account-1',
  calendar_id: 'holidays@example.com',
  calendar_name: 'Holidays',
  color: 'GREEN',
  connectionExists: true,
  is_enabled: false,
};

function panelState(
  overrides: Partial<Record<keyof CalendarListPanelState, unknown>> = {}
) {
  return {
    accounts: [account],
    calendarsByAccount: { [account.id]: [holidays] },
    disconnectMutation: mutation(),
    disconnectingId: null,
    getCalendarColor: () => 'currentColor',
    googleAuthMutation: mutation(),
    handleToggle: vi.fn(),
    isLoadingCalendars: false,
    manualSyncDisabled: false,
    microsoftAuthMutation: mutation(),
    needsReconnectAccounts: [],
    ownCalendarIds: new Set<string>(),
    providerAccountStatuses: {},
    retrySyncStatus: vi.fn(),
    syncMutation: mutation(),
    syncStatus: { kind: 'healthy', lastSuccessAt: '2026-11-13T22:20:00Z' },
    togglingIds: new Set<string>(),
    togglingTuturuuuIds: new Set<string>(),
    toggleWorkspaceCalendarMutation: mutation(),
    workspaceCalendars: [
      {
        id: 'primary',
        name: 'Personal',
        color: 'BLUE',
        is_enabled: true,
        is_system: true,
      },
    ],
    ...overrides,
  } as unknown as CalendarListPanelState;
}

function openAccountMenu() {
  fireEvent.keyDown(
    screen.getByRole('button', { name: 'account_actions:a@example.com' }),
    { key: 'Enter' }
  );
}

afterEach(() => cleanup());

describe('CalendarListPanel', () => {
  it('keeps read-only calendars toggleable and explains them in a tooltip', () => {
    const state = panelState();
    render(<CalendarListPanel state={state} />);
    const row = screen.getByRole('button', { name: 'Holidays' });
    expect(row).toHaveAccessibleDescription('read_only');
    expect(row).toHaveAttribute('data-slot', 'tooltip-trigger');
    expect(row).not.toBeDisabled();
    fireEvent.click(row);
    expect(state.handleToggle).toHaveBeenCalledWith(
      'connection-holidays',
      false,
      expect.objectContaining({ calendar_id: 'holidays@example.com' })
    );
  });

  it('says how to go on while none of an account’s calendars is on', () => {
    render(<CalendarListPanel state={panelState()} />);
    expect(screen.getByText('none_on')).toBeVisible();
    cleanup();

    const calendars = [holidays, { ...holidays, id: 'main', is_enabled: true }];
    for (const listed of [calendars, []]) {
      render(
        <CalendarListPanel
          state={panelState({ calendarsByAccount: { [account.id]: listed } })}
        />
      );
      expect(screen.queryByText('none_on')).toBeNull();
      cleanup();
    }
  });

  it('says without a warning that importing is switched off', () => {
    const syncStatus = { kind: 'import_off', lastSuccessAt: null };
    render(<CalendarListPanel state={panelState({ syncStatus })} />);
    expect(screen.getByText('import_off')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
  });

  it('toggles a workspace calendar with the calendar permission', () => {
    const state = panelState();
    render(<CalendarListPanel state={state} />);
    fireEvent.click(screen.getByRole('button', { name: 'Personal' }));
    expect(state.toggleWorkspaceCalendarMutation.mutate).toHaveBeenCalledWith({
      id: 'primary',
      is_enabled: false,
    });
    expect(screen.queryByText('manage_required')).toBeNull();
  });

  it('locks workspace calendars and says why without the permission', () => {
    const state = panelState({ calendarsReadOnly: true });
    render(<CalendarListPanel state={state} />);
    const row = screen.getByRole('button', { name: 'Personal' });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(row);
    expect(state.toggleWorkspaceCalendarMutation.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('manage_required')).toBeVisible();

    // The caller's own provider calendars are not affected.
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }));
    expect(state.handleToggle).toHaveBeenCalled();
  });

  it('keeps own calendars toggleable without the permission', () => {
    const state = panelState({
      calendarsReadOnly: true,
      ownCalendarIds: new Set(['primary']),
    });
    render(<CalendarListPanel state={state} />);
    fireEvent.click(screen.getByRole('button', { name: 'Personal' }));
    expect(state.toggleWorkspaceCalendarMutation.mutate).toHaveBeenCalledWith({
      id: 'primary',
      is_enabled: false,
    });
  });

  it('asks for confirmation before disconnecting an account', () => {
    const state = panelState();
    render(<CalendarListPanel state={state} />);
    openAccountMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'disconnect' }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('disconnect_title:a@example.com');
    expect(state.disconnectMutation.mutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'disconnect' }));
    expect(state.disconnectMutation.mutate).toHaveBeenCalledWith(account.id);
  });

  it('does not disconnect when the confirmation is cancelled', () => {
    const state = panelState();
    render(<CalendarListPanel state={state} />);
    openAccountMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    expect(state.disconnectMutation.mutate).not.toHaveBeenCalled();
  });

  it('reconnects through the existing provider auth mutation', () => {
    const state = panelState();
    render(<CalendarListPanel state={state} />);
    openAccountMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'reconnect' }));
    expect(state.googleAuthMutation.mutate).toHaveBeenCalledWith({
      reconnect: true,
    });
  });

  it('lists a quarantined account so it can be reconnected', () => {
    const state = panelState({
      accounts: [],
      calendarsByAccount: {},
      needsReconnectAccounts: [
        {
          id: 'held',
          provider: 'microsoft',
          account_email: 'held@example.com',
          account_name: null,
          deactivated_reason: 'invalid_grant',
          deactivated_at: '2026-11-13T00:00:00Z',
        },
      ],
    });
    render(<CalendarListPanel state={state} />);
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'account_actions:held@example.com' }),
      { key: 'Enter' }
    );
    expect(screen.getByRole('menuitem', { name: 'sync_now' })).toHaveAttribute(
      'data-disabled'
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'reconnect' }));
    expect(state.microsoftAuthMutation.mutate).toHaveBeenCalledTimes(1);
  });
});
