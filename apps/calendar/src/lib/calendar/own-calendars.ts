import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';

/**
 * Ids of the calendars that only this person's accounts feed: at least one
 * connection points to the calendar, and every connection that does uses one
 * of the person's own accounts in the workspace. A connection without an
 * account belongs to nobody, so it keeps a calendar out.
 *
 * Pass `calendarId` to check one calendar. The answer then counts every
 * connection that points to it. Lookup errors throw.
 */
export async function listOwnCalendarIds(
  sbAdmin: TypedSupabaseClient,
  {
    calendarId,
    userId,
    wsId,
  }: { calendarId?: string; userId: string; wsId: string }
): Promise<string[]> {
  const { data: accounts, error: accountsError } = await sbAdmin
    .from('calendar_auth_tokens')
    .select('id')
    .eq('user_id', userId)
    .eq('ws_id', wsId);
  if (accountsError) throw accountsError;
  if (!accounts?.length) return [];

  const connectionsQuery = sbAdmin
    .from('calendar_connections')
    .select('workspace_calendar_id, auth_token_id');
  const { data: connections, error: connectionsError } = await (calendarId
    ? connectionsQuery.eq('workspace_calendar_id', calendarId)
    : connectionsQuery.eq('ws_id', wsId));
  if (connectionsError) throw connectionsError;

  const ownAccounts = new Set(accounts.map((account) => account.id));
  const own = new Set<string>();
  const shared = new Set<string>();
  for (const connection of connections ?? []) {
    if (!connection.workspace_calendar_id) continue;
    const target =
      connection.auth_token_id && ownAccounts.has(connection.auth_token_id)
        ? own
        : shared;
    target.add(connection.workspace_calendar_id);
  }
  return [...own].filter((id) => !shared.has(id));
}
