import type {
  CalendarConnectionOwner,
  VisibleCalendarConnection,
} from '@tuturuuu/internal-api/calendar';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { CalendarConnection } from '@tuturuuu/types';
import { validate } from 'uuid';

export interface ConnectionViewer {
  managesCalendar: boolean;
  /** The person's own accounts in the workspace, disconnected ones included. */
  ownAccountIds: ReadonlySet<string>;
}

/**
 * Stands in for a name the person may not see. Installed phone apps need text
 * here, so the field is never empty.
 */
export const HIDDEN_CONNECTION_NAME = 'Calendar';

/** The one place that decides who sees the name of a colleague's calendar. */
export function seesConnectionNames(viewer: ConnectionViewer) {
  return viewer.managesCalendar;
}

/**
 * The one place that decides who sees the provider's id of a colleague's
 * calendar. The calendar matches events with connections by this id, and only
 * people with `manage_calendar` load events.
 */
export function seesProviderCalendarIds(viewer: ConnectionViewer) {
  return viewer.managesCalendar;
}

export async function readConnectionViewer(
  sbAdmin: TypedSupabaseClient,
  { userId, wsId }: { userId: string; wsId: string }
): Promise<ConnectionViewer> {
  const [accounts, permission] = await Promise.all([
    sbAdmin
      .from('calendar_auth_tokens')
      .select('id')
      .eq('user_id', userId)
      .eq('ws_id', wsId),
    sbAdmin.rpc('has_workspace_permission', {
      p_ws_id: wsId,
      p_user_id: userId,
      p_permission: 'manage_calendar',
    }),
  ]);
  if (accounts.error) throw accounts.error;
  if (permission.error) throw permission.error;

  return {
    managesCalendar: permission.data === true,
    ownAccountIds: new Set((accounts.data ?? []).map(({ id }) => id)),
  };
}

/**
 * What a person may see of a connection. Their own come in full, and so do
 * connections without an account for someone with `manage_calendar`, who looks
 * after them. Of any other connection only the fields listed here leave the
 * server, and the account never does.
 */
export function showConnection(
  row: CalendarConnection,
  viewer: ConnectionViewer
): VisibleCalendarConnection {
  const owner: CalendarConnectionOwner = !row.auth_token_id
    ? 'nobody'
    : viewer.ownAccountIds.has(row.auth_token_id)
      ? 'you'
      : 'colleague';
  if (owner === 'you' || (owner === 'nobody' && viewer.managesCalendar)) {
    return { ...row, name_hidden: false, owner };
  }

  const named = seesConnectionNames(viewer);
  return {
    auth_token_id: null,
    calendar_id: seesProviderCalendarIds(viewer) ? row.calendar_id : row.id,
    calendar_name: named ? row.calendar_name : HIDDEN_CONNECTION_NAME,
    color: row.color,
    id: row.id,
    is_enabled: row.is_enabled,
    name_hidden: !named,
    owner,
    workspace_calendar_id: row.workspace_calendar_id,
    ws_id: row.ws_id,
    ...(viewer.managesCalendar ? { provider: row.provider } : {}),
  };
}

/**
 * Reads the connections of a workspace once: `rows` for the server's own
 * decisions, `visible` for the answer. Never send `rows` to a person.
 */
export async function readConnections(
  sbAdmin: TypedSupabaseClient,
  { userId, wsId }: { userId: string; wsId: string }
): Promise<{
  rows: CalendarConnection[];
  visible: VisibleCalendarConnection[];
}> {
  const [viewer, connections] = await Promise.all([
    readConnectionViewer(sbAdmin, { userId, wsId }),
    sbAdmin
      .from('calendar_connections')
      .select('*')
      .eq('ws_id', wsId)
      .order('created_at', { ascending: true }),
  ]);
  if (connections.error) throw connections.error;

  const rows = connections.data ?? [];
  return { rows, visible: rows.map((row) => showConnection(row, viewer)) };
}

/** All connections of a workspace, as this member may see them. */
export async function listVisibleConnections(
  sbAdmin: TypedSupabaseClient,
  scope: { userId: string; wsId: string }
): Promise<VisibleCalendarConnection[]> {
  return (await readConnections(sbAdmin, scope)).visible;
}

/** For pages: they open without the connections when these can't be read. */
export async function listVisibleConnectionsForPage(
  sbAdmin: TypedSupabaseClient,
  scope: { userId: string; wsId: string }
): Promise<VisibleCalendarConnection[]> {
  try {
    return await listVisibleConnections(sbAdmin, scope);
  } catch (error) {
    console.error('Failed to read calendar connections for a page', { error });
    return [];
  }
}

/**
 * Whether an id names a connection of the workspace. `showConnection` sends
 * that id in place of a provider's calendar id the person may not see, and it
 * must never come back as a calendar to connect.
 */
export async function isConnectionId(
  sbAdmin: TypedSupabaseClient,
  { id, wsId }: { id: string; wsId: string }
): Promise<boolean> {
  if (!validate(id)) return false;
  const { data, error } = await sbAdmin
    .from('calendar_connections')
    .select('id')
    .eq('ws_id', wsId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** Failing calendars, each with the name this person may see. */
export function nameFailures<
  Failure extends { calendarName: string; connectionId: string },
>(
  failures: readonly Failure[],
  visible: readonly VisibleCalendarConnection[]
): Failure[] {
  const named = new Set(
    visible.filter((shown) => !shown.name_hidden).map(({ id }) => id)
  );
  return failures.map((failure) =>
    named.has(failure.connectionId)
      ? failure
      : { ...failure, calendarName: HIDDEN_CONNECTION_NAME }
  );
}
