import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

interface AccountCalendar {
  id: string;
  name: string;
  color: string;
  /** What the account may do with it, so that nobody writes where it can't. */
  accessRole: string;
}

/**
 * Adds the calendars of an account that this workspace doesn't have from it
 * yet, switched on. A calendar that is there keeps its switch, so signing in
 * again brings back nothing a person switched off. One that is already on
 * through another account starts switched off, so it isn't on twice. A row
 * without an account doesn't count, because no sync reads it.
 */
export async function saveNewCalendars(
  supabase: Pick<TypedSupabaseClient, 'from'>,
  {
    accountId,
    calendars,
    provider,
    wsId,
  }: {
    accountId: string;
    calendars: AccountCalendar[];
    provider: 'google' | 'microsoft';
    wsId: string;
  }
): Promise<void> {
  const { data, error } = await supabase
    .from('calendar_connections')
    .select('auth_token_id, calendar_id, is_enabled')
    .eq('ws_id', wsId)
    .eq('provider', provider);
  if (error) throw error;

  const saved = data ?? [];
  const missing = calendars.filter(
    ({ id }) =>
      !saved.some(
        (row) => row.auth_token_id === accountId && row.calendar_id === id
      )
  );
  if (missing.length === 0) return;

  const { error: insertError } = await supabase
    .from('calendar_connections')
    .insert(
      missing.map(({ accessRole, color, id, name }) => ({
        ws_id: wsId,
        calendar_id: id,
        calendar_name: name,
        is_enabled: !saved.some(
          (row) => row.auth_token_id && row.calendar_id === id && row.is_enabled
        ),
        color,
        access_role: accessRole,
        auth_token_id: accountId,
        provider,
      }))
    );
  if (insertError) throw insertError;
}
