import type { CalendarConnection } from '@tuturuuu/types';

/** Whose account a connection uses. A connection without one has no owner. */
export type CalendarConnectionOwner = 'you' | 'colleague' | 'nobody';

type DrawnConnectionField =
  | 'calendar_id'
  | 'calendar_name'
  | 'color'
  | 'id'
  | 'is_enabled'
  | 'workspace_calendar_id'
  | 'ws_id';

/**
 * A connection as the signed-in person may see it. Their own comes in full. Of
 * a colleague's connection only the first fields arrive, never the account.
 */
export type VisibleCalendarConnection = Pick<
  CalendarConnection,
  DrawnConnectionField
> &
  Partial<Omit<CalendarConnection, DrawnConnectionField>> & {
    /** True when `calendar_name` is a placeholder. */
    name_hidden: boolean;
    owner: CalendarConnectionOwner;
  };

export interface CalendarAccount {
  id: string;
  provider: 'google' | 'microsoft' | string;
  account_email: string | null;
  account_name: string | null;
  is_active: boolean | null;
  created_at: string | null;
  expires_at: string | null;
}

export interface CalendarAccountNeedingReconnect {
  id: string;
  provider: 'google' | 'microsoft' | string;
  account_email: string | null;
  account_name: string | null;
  deactivated_reason: string;
  deactivated_at: string;
}

export interface CalendarAccountsResponse {
  accounts: CalendarAccount[];
  grouped: {
    google: CalendarAccount[];
    microsoft: CalendarAccount[];
  };
  total: number;
  // Accounts whose credential the provider rejected; reconnect restores them.
  needsReconnect?: CalendarAccountNeedingReconnect[];
}

export interface CalendarAccountDisconnectResponse {
  message: string;
  success: true;
}
