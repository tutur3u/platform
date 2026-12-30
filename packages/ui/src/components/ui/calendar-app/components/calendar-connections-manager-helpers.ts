import type {
  CalendarAccountNeedingReconnect,
  CalendarSourceOption,
} from '@tuturuuu/internal-api/calendar';
import type { ConnectedAccount } from './calendar-types';

export interface AccountsResponse {
  accounts: ConnectedAccount[];
  grouped: {
    google: ConnectedAccount[];
    microsoft: ConnectedAccount[];
  };
  total: number;
  needsReconnect?: CalendarAccountNeedingReconnect[];
}

export interface WorkspaceCalendar {
  id: string;
  ws_id: string;
  name: string;
  description: string | null;
  color: string | null;
  calendar_type: 'primary' | 'tasks' | 'habits' | 'custom';
  is_system: boolean;
  is_enabled: boolean;
  position: number;
}

export interface WorkspaceCalendarsResponse {
  calendars: WorkspaceCalendar[];
  grouped: {
    system: WorkspaceCalendar[];
    custom: WorkspaceCalendar[];
  };
  total: number;
}

export interface ManualSyncResponse {
  ok: boolean;
  alreadyRunning?: boolean;
  code?: string;
  error?: string;
  retryAfterSeconds?: number | null;
}

export function sourceInputFromOption(option: CalendarSourceOption) {
  if (option.provider === 'tuturuuu') {
    return {
      provider: 'tuturuuu' as const,
      workspaceCalendarId: option.workspaceCalendarId,
    };
  }

  return {
    provider: option.provider,
    connectionId: option.connectionId,
  };
}

type OwnedConnection = {
  id: string;
  auth_token_id?: string | null;
  owner?: 'you' | 'colleague' | 'nobody';
};

/**
 * Whose account a connection uses. The server says so. Connections from an
 * older answer are compared with the person's own accounts instead; returns
 * null while those are not loaded.
 */
function connectionOwner(
  { auth_token_id: accountId, owner }: OwnedConnection,
  accounts: readonly { id: string }[] | undefined
) {
  if (owner === 'you') return 'self' as const;
  if (owner === 'colleague') return 'other' as const;
  if (owner === 'nobody' || !accountId) return 'none' as const;
  if (!accounts) return null;
  return accounts.some(({ id }) => id === accountId)
    ? ('self' as const)
    : ('other' as const);
}

/**
 * How to pause a failing calendar. Your own calendar stops syncing and keeps
 * its saved events in view. Any other calendar can only be switched off as a
 * whole, which takes `manage_calendar`; only the owner of the account can
 * switch it on again. Returns null while it is not known whose calendar it is.
 */
export function pauseCalendarChange(
  connectionId: string,
  connections: readonly OwnedConnection[],
  accounts: readonly { id: string }[] | undefined
) {
  const connection = connections.find(({ id }) => id === connectionId);
  const owner = connection && connectionOwner(connection, accounts);
  if (!owner) return null;
  if (owner === 'self')
    return {
      owner,
      request: { syncInboundEnabled: false },
      connection: { sync_inbound_enabled: false },
      message: 'sync_recovery.calendar_paused' as const,
    };
  return {
    owner,
    request: { isEnabled: false },
    connection: { is_enabled: false },
    message:
      owner === 'other'
        ? ('sync_recovery.calendar_switched_off' as const)
        : ('calendar_disabled' as const),
  };
}

/** The person's own accounts, or undefined while the list is not loaded. */
export function ownCalendarAccounts(
  response: Pick<AccountsResponse, 'accounts' | 'needsReconnect'> | undefined
) {
  return response && [...response.accounts, ...(response.needsReconnect ?? [])];
}

export function getCalendarColor(color: string) {
  const colors: Record<string, string> = {
    BLUE: '#3b82f6',
    RED: '#ef4444',
    GREEN: '#22c55e',
    YELLOW: '#eab308',
    ORANGE: '#f97316',
    PURPLE: '#a855f7',
    PINK: '#ec4899',
    CYAN: '#06b6d4',
    GRAY: '#6b7280',
  };

  return colors[color.toUpperCase()] || color;
}
