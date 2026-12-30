import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CalendarConnection,
  CalendarSyncProvider,
} from '../../../../hooks/use-calendar-sync';
import { toast } from '../../sonner';
import { CalendarListPanel } from './calendar-list-panel';
import { useCalendarConnectionsManager } from './use-calendar-connections-manager';

const api = vi.hoisted(() => ({
  createCalendarConnection: vi.fn(),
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
  listProviderCalendars: async () => ({
    accountStatuses: {},
    byAccount: {
      'account-1': ['Family', 'Work'].map((name) => ({
        id: `${name}@example.com`,
        accessRole: 'owner',
        accountId: 'account-1',
        name,
      })),
    },
  }),
  listWorkspaceCalendars: async () => ({ calendars: [], canManage: false }),
  syncWorkspaceCalendar: async () => ({ ok: true }),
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

const saved = {
  id: 'connection-1',
  ws_id: 'ws-1',
  calendar_id: 'Work@example.com',
  calendar_name: 'Work',
  access_role: 'owner',
  auth_token_id: 'account-1',
  color: null,
  is_enabled: true,
  name_hidden: false,
  owner: 'you',
} satisfies CalendarConnection;

function Panel() {
  return <CalendarListPanel state={useCalendarConnectionsManager('ws-1')} />;
}

function openPanel(connections: CalendarConnection[] = []) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendarSyncProvider
        initialCalendarConnections={connections}
        wsId="ws-1"
      >
        <Panel />
      </CalendarSyncProvider>
    </QueryClientProvider>
  );
}

const work = (pressed: boolean) =>
  screen.findByRole('button', { name: 'Work', pressed });

const rows = () =>
  screen
    .getAllByRole('button', { name: /^(Family|Work)$/ })
    .map((button) => button.textContent);

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => cleanup());

describe('switching on a calendar for the first time', () => {
  it.each([
    [
      'saved now',
      () => api.createCalendarConnection.mockResolvedValueOnce(saved),
    ],
    [
      'saved before',
      () => {
        api.createCalendarConnection.mockRejectedValueOnce(
          Object.assign(new Error('Conflict'), { status: 409 })
        );
        api.updateCalendarConnection.mockResolvedValueOnce(saved);
      },
    ],
  ])('is on at once and off again after a click: %s', async (_, answer) => {
    answer();
    openPanel();
    const row = await work(false);
    expect(screen.getByText('none_on')).toBeVisible();

    fireEvent.click(row);
    expect(await work(true)).toBe(row);
    expect(screen.queryByText('none_on')).toBeNull();
    expect(api.createCalendarConnection).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      expect.objectContaining({
        authTokenId: 'account-1',
        calendarId: 'Work@example.com',
        isEnabled: true,
      })
    );
    expect(rows()).toEqual(['Family', 'Work']);

    await waitFor(() => expect(row).toBeEnabled());
    api.updateCalendarConnection.mockResolvedValueOnce({
      ...saved,
      is_enabled: false,
    });
    fireEvent.click(row);
    expect(await work(false)).toBe(row);
    expect(api.updateCalendarConnection).toHaveBeenLastCalledWith({
      id: 'connection-1',
      isEnabled: false,
    });
    expect(api.createCalendarConnection).toHaveBeenCalledOnce();
    expect(screen.getByText('none_on')).toBeVisible();
  });

  it('goes back to off and says so when it could not be saved', async () => {
    api.createCalendarConnection.mockRejectedValueOnce(new Error('Failed'));
    openPanel();
    const row = await work(false);
    fireEvent.click(row);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith('toggle_failed')
    );
    await waitFor(() => expect(row).toBeEnabled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(api.updateCalendarConnection).not.toHaveBeenCalled();
    expect(await work(false)).toBe(row);
    expect(screen.getByText('none_on')).toBeVisible();
  });

  it('saves two quick clicks once', async () => {
    let answer = (_: typeof saved) => {};
    api.createCalendarConnection.mockReturnValueOnce(
      new Promise<typeof saved>((resolve) => {
        answer = resolve;
      })
    );
    openPanel();
    const row = await work(false);
    fireEvent.click(row);
    fireEvent.click(row);
    expect(row).toBeDisabled();
    answer(saved);
    expect(await work(true)).toBe(row);
    await waitFor(() => expect(row).toBeEnabled());
    expect(api.createCalendarConnection).toHaveBeenCalledOnce();
    expect(api.updateCalendarConnection).not.toHaveBeenCalled();
  });
});

describe('switching off a calendar', () => {
  it('goes back to on and says so when it could not be saved', async () => {
    api.updateCalendarConnection.mockRejectedValueOnce(new Error('Failed'));
    openPanel([saved]);
    const row = await work(true);
    await screen.findByRole('button', { name: 'Family' });
    expect(rows()).toEqual(['Work', 'Family']);
    expect(await work(true)).toBe(row);
    fireEvent.click(row);
    fireEvent.click(row);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith('toggle_failed')
    );
    expect(await work(true)).toBe(row);
    expect(api.updateCalendarConnection).toHaveBeenCalledExactlyOnceWith({
      id: 'connection-1',
      isEnabled: false,
    });
    expect(screen.queryByText('none_on')).toBeNull();
  });
});
