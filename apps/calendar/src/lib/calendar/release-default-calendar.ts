import type { SupabaseClient } from '@tuturuuu/supabase';
import { getWorkspaceCalendars } from './source-resolver';

/**
 * Points every default at the workspace's own calendar that still points at a
 * calendar of a disconnected account. The row also holds the sync choices, so
 * it is changed, never deleted.
 */
export async function releaseDefaultCalendar(args: {
  sbAdmin: SupabaseClient;
  wsId: string;
  accountId: string;
}) {
  const { data: connections, error } = await args.sbAdmin
    .from('calendar_connections')
    .select('id')
    .eq('auth_token_id', args.accountId)
    .eq('ws_id', args.wsId);
  if (error) throw error;
  if (!connections?.length) return;

  const calendars = await getWorkspaceCalendars(args.sbAdmin, args.wsId);
  const own =
    calendars.find((calendar) => calendar.calendar_type === 'primary') ??
    calendars[0];
  if (!own) return;

  const { error: updateError } = await (args.sbAdmin as any)
    .schema('private')
    .from('calendar_user_workspace_preferences')
    .update({
      default_provider: 'tuturuuu',
      default_workspace_calendar_id: own.id,
      default_calendar_connection_id: null,
    })
    .eq('ws_id', args.wsId)
    .in(
      'default_calendar_connection_id',
      connections.map((connection) => connection.id)
    );
  if (updateError) throw updateError;
}
