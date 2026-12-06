import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import { decryptEventsFromStorage } from '@/lib/workspace-encryption';
import { listInvitedEvents } from './invited-events';

/**
 * Invited events for a personal Calendar read. Any other workspace gets none,
 * and a failed lookup leaves the viewer's own events untouched.
 */
export async function readInvitedEventsForPersonalCalendar({
  sbAdmin,
  wsId,
  userId,
  startAt,
  endAt,
}: {
  sbAdmin: TypedSupabaseClient;
  wsId: string;
  userId: string;
  startAt: string;
  endAt: string;
}): Promise<CalendarEvent[]> {
  try {
    const { data: workspace, error } = await sbAdmin
      .from('workspaces')
      .select('personal, creator_id')
      .eq('id', wsId)
      .maybeSingle();
    if (error) throw error;
    if (!workspace?.personal || workspace.creator_id !== userId) return [];

    const events = await listInvitedEvents(
      {
        sbAdmin,
        getAuthUser: async (id) => {
          const { data, error: authError } =
            await sbAdmin.auth.admin.getUserById(id);
          return authError ? null : (data.user ?? null);
        },
        decrypt: (rows, rowsWsId) => decryptEventsFromStorage(rows, rowsWsId),
      },
      { viewerId: userId, ownWsId: wsId, startAt, endAt }
    );
    return events as CalendarEvent[];
  } catch (error) {
    console.warn('Failed to read invited Calendar events', { wsId, error });
    return [];
  }
}
