import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { createShownEventsFilter } from '@tuturuuu/utils/calendar-shown-events';

/** One stored event, or null when the workspace doesn't have or show it. */
export async function readShownEvent(
  sbAdmin: TypedSupabaseClient,
  { eventId, wsId }: { eventId: string; wsId: string }
) {
  const { data: event, error } = await sbAdmin
    .from('workspace_calendar_events')
    .select('*')
    .eq('id', eventId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw error;
  if (!event) return null;

  const filterShown = createShownEventsFilter(() => sbAdmin, wsId);
  return (await filterShown([event]))[0] ?? null;
}
