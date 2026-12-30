import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  type CalendarEventSource,
  createShownEventsFilter,
} from '@tuturuuu/utils/calendar-shown-events';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { unsupportedProviderSaga } from '@/lib/calendar/google-color-operations/provider-saga-routes';
import { getCalendarRetainedGeneration } from '@/lib/calendar/google-color-operations/retained-generation-request-access';
import { operationFailure } from '@/lib/calendar/google-color-operations/route-handlers';
import { authorizeCalendarEventManagement } from '@/lib/calendar-event-permission';

const eventUnavailable = () =>
  NextResponse.json({ error: 'Event unavailable' }, { status: 404 });

/** Resolve legacy identifiers through the authenticated client's RLS before
 * passing the exact workspace/event into the freshly authorized mutation path. */
export async function authorizeLegacySync(
  request: Request,
  supabase: TypedSupabaseClient,
  input: { eventId?: string; googleEventId?: string; wsId?: string },
  options: { recoverable?: boolean } = {}
) {
  if (input.eventId && !z.guid().safeParse(input.eventId).success)
    return {
      error: NextResponse.json({ error: 'Invalid event ID' }, { status: 400 }),
    };
  let event:
    | (CalendarEventSource & {
        id: string;
        ws_id: string;
        google_event_id: string | null;
      })
    | null = null;
  if (input.eventId || input.googleEventId) {
    let query = supabase
      .from('workspace_calendar_events')
      .select(
        'id, ws_id, google_event_id, provider, external_calendar_id, google_calendar_id, scheduling_metadata'
      );
    query = input.eventId
      ? query.eq('id', input.eventId)
      : query.eq('google_event_id', input.googleEventId!);
    const result = await query.maybeSingle();
    if (result.error || !result.data) return { error: eventUnavailable() };
    event = result.data;
  }
  const wsId = event?.ws_id ?? input.wsId;
  if (!wsId)
    return {
      error: NextResponse.json(
        { error: 'Missing workspace ID' },
        { status: 400 }
      ),
    };
  const access = await authorizeCalendarEventManagement(request, wsId);
  if ('error' in access) return access;
  if (event) {
    const filterShown = createShownEventsFilter(() => access.sbAdmin, wsId);
    let shown: unknown[];
    try {
      shown = await filterShown([event]);
    } catch {
      return {
        error: NextResponse.json(
          { error: 'Failed to read calendar connections' },
          { status: 503 }
        ),
      };
    }
    if (!shown.length) return { error: eventUnavailable() };
    if (input.googleEventId && event.google_event_id !== input.googleEventId)
      return {
        error: NextResponse.json(
          { error: 'Event identity changed' },
          { status: 409 }
        ),
      };
  }
  if (event && !options.recoverable) {
    try {
      if (await getCalendarRetainedGeneration(request, wsId, event.id))
        return { error: unsupportedProviderSaga() };
    } catch (error) {
      return { error: operationFailure(error) };
    }
  }
  return { ...access, event };
}
