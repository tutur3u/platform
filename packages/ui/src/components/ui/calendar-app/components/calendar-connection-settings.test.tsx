import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarSyncProvider } from '../../../../hooks/use-calendar-sync';
import { toast } from '../../sonner';
import { CalendarConnectionsSettingsContent } from './calendar-connections-settings-content';
import { useCalendarConnectionsManager } from './use-calendar-connections-manager';

const api = vi.hoisted(() => ({
  disconnectCalendarAccount: vi.fn(),
  syncWorkspaceCalendar: vi.fn(),
  updateCalendarConnection: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/calendar', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/calendar')>()),
  ...api,
  getWorkspaceCalendarDefaultSource: async () => ({ options: [] }),
  getWorkspaceCalendarSyncPreferences: async () => ({ options: [] }),
  getWorkspaceCalendarSyncStatus: async () => ({
    failedCalendars: [],
    health: {
      currentlyRunning: false,
      lastFailureAt: null,
      lastSuccessAt: '2026-12-01T00:00:00Z',
      reason: null,
      retryAfterSeconds: null,
      state: 'healthy',
    },
  }),
  listCalendarAccounts: async () => ({
    accounts: [
      {
        id: 'account-1',
        provider: 'google',
        account_email: 'member@example.com',
        account_name: null,
        is_active: true,
        created_at: null,
        expires_at: null,
      },
    ],
  }),
  listProviderCalendars: async () => ({ accountStatuses: {}, byAccount: {} }),
  listWorkspaceCalendars: async () => ({ calendars: [], canManage: false }),
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserProfile: async () => null,
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('next-intl', () => ({
  useFormatter: () => ({ relativeTime: () => '' }),
  useTranslations: () => (key: string) => key,
}));
vi.mock('../../sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('./calendar-sync-recovery', () => ({
  CalendarSyncRecovery: () => null,
}));
vi.mock('./calendar-sync-settings-panel', () => ({
  CalendarSyncSettingsPanel: () => null,
}));

const connection = {
  id: 'connection-1',
  ws_id: 'ws-1',
  calendar_id: 'Work@example.com',
  calendar_name: 'Work',
  access_role: 'owner',
  auth_token_id: 'account-1',
  color: null,
  is_enabled: true,
  sync_delete_enabled: true,
  sync_inbound_enabled: true,
  sync_outbound_enabled: false,
};
const ofAnotherAccount = {
  ...connection,
  id: 'connection-2',
  calendar_id: 'Family@example.com',
  calendar_name: 'Family',
  auth_token_id: 'account-2',
};

function Settings() {
  const state = useCalendarConnectionsManager('ws-1');
  return (
    <>
      <output>{state.enabledCount}</output>
      <button onClick={() => state.syncMutation.mutate()} type="button">
        sync now
      </button>
      <CalendarConnectionsSettingsContent state={state} />
    </>
  );
}

/** Opens the calendars of the account in the settings. */
async function openAccount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendarSyncProvider
        initialCalendarConnections={[connection, ofAnotherAccount]}
        wsId="ws-1"
      >
        <Settings />
      </CalendarSyncProvider>
    </QueryClientProvider>
  );
  const tab = screen.getByRole('tab', { name: 'settings_tab_accounts' });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(await screen.findByText('member@example.com'));
  await waitFor(() => expect(setting('send')).toBeEnabled());
}

/** The switch next to a label. */
const setting = (label: string) =>
  screen.getByText(label).nextElementSibling as HTMLElement;

const calendar = () => screen.getAllByRole('switch')[0]!;
const calendarsOn = () => screen.getByRole('status').textContent;

beforeEach(() => {
  vi.resetAllMocks();
  api.syncWorkspaceCalendar.mockResolvedValue({ ok: true });
});
afterEach(() => cleanup());

describe('sync now', () => {
  it.each([
    [{ ok: true }, 'success', 'sync_recovery.completed'],
    [{ ok: true, skipped: true }, 'info', 'sync_recovery.import_off'],
  ] as const)('answers %o with %s', async (answer, kind, text) => {
    await openAccount();
    api.syncWorkspaceCalendar.mockResolvedValue(answer);
    fireEvent.click(screen.getByRole('button', { name: 'sync now' }));
    await waitFor(() => expect(toast[kind]).toHaveBeenCalledWith(text));
    if (kind === 'info') expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('settings of a connected calendar', () => {
  it.each([
    ['import', 'syncInboundEnabled', 'sync_inbound_enabled', true],
    ['send', 'syncOutboundEnabled', 'sync_outbound_enabled', false],
    ['deletes', 'syncDeleteEnabled', 'sync_delete_enabled', true],
  ])('shows what was saved: %s', async (label, field, column, before) => {
    await openAccount();
    for (const next of [!before, before]) {
      api.updateCalendarConnection.mockResolvedValueOnce({
        ...connection,
        [column]: next,
      });
      fireEvent.click(setting(label));
      await waitFor(() =>
        expect(setting(label)).toHaveAttribute('aria-checked', String(next))
      );
      expect(api.updateCalendarConnection).toHaveBeenLastCalledWith({
        id: 'connection-1',
        [field]: next,
      });
      await waitFor(() => expect(setting(label)).toBeEnabled());
    }
    expect(api.updateCalendarConnection).toHaveBeenCalledTimes(2);
  });

  it('keeps a calendar off that was switched off meanwhile', async () => {
    let answer = (_: typeof connection) => {};
    api.updateCalendarConnection.mockReturnValueOnce(
      new Promise<typeof connection>((resolve) => {
        answer = resolve;
      })
    );
    api.updateCalendarConnection.mockResolvedValueOnce({
      ...connection,
      is_enabled: false,
    });
    await openAccount();
    fireEvent.click(setting('send'));
    await waitFor(() =>
      expect(api.updateCalendarConnection).toHaveBeenCalledOnce()
    );
    fireEvent.click(calendar());
    await waitFor(() => expect(calendarsOn()).toBe('1'));
    answer({ ...connection, sync_outbound_enabled: true });
    await waitFor(() =>
      expect(setting('send')).toHaveAttribute('aria-checked', 'true')
    );
    expect(calendar()).toHaveAttribute('aria-checked', 'false');
    expect(calendarsOn()).toBe('1');
  });
});

describe('disconnecting an account', () => {
  it('no longer counts its calendars as on', async () => {
    api.disconnectCalendarAccount.mockResolvedValueOnce({ success: true });
    await openAccount();
    expect(calendarsOn()).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'disconnect' }));
    await waitFor(() => expect(calendarsOn()).toBe('1'));
    expect(api.disconnectCalendarAccount).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      'account-1'
    );
  });
});
