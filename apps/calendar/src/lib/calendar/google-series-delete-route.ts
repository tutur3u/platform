import { google } from '@tuturuuu/google';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { unsupportedProviderSaga } from './google-color-operations/provider-saga-routes';
import { googleColorOperationModeEnabled } from './google-color-operations/route-handlers';
import {
  deleteGoogleSeriesScope,
  type GoogleSeriesIdentity,
  type GoogleSeriesRow,
  googleSeriesIdentity,
  parseSeriesDeleteScope,
  SeriesDeleteError,
  seriesRowIdsToDelete,
} from './google-series-delete';
import { createGoogleAuthClient } from './provider-writes';
import { resolveCalendarSourceForEvent } from './source-resolver';

const ROW_COLUMNS =
  'id,provider,start_at,google_event_id,external_event_id,google_calendar_id,external_calendar_id,scheduling_metadata,source_calendar_id';
const ROW_PAGE = 1000;

function failure(status: number, error: string, code: string) {
  return NextResponse.json({ error, code }, { status });
}

function providerStatus(error: unknown) {
  const status =
    (error as { response?: { status?: unknown } })?.response?.status ??
    (error as { code?: unknown })?.code;
  return typeof status === 'number' ? status : undefined;
}

/** Removes the local rows of the series (from `cutoff`, when given). */
async function deleteLocalSeriesRows(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  identity: GoogleSeriesIdentity,
  cutoff: string | null,
  event: GoogleSeriesRow
) {
  const eventId = event.id;
  const ids = new Set<string>(eventId ? [eventId] : []);
  // Ids are validated against GOOGLE_MASTER_ID, so they cannot alter the
  // filter; `_` matching any character only widens the read, and the exact
  // series match happens in seriesRowIdsToDelete.
  const master = identity.masterId;
  for (let from = 0; ; from += ROW_PAGE) {
    const { data: rows, error } = await sbAdmin
      .from('workspace_calendar_events')
      .select(ROW_COLUMNS)
      .eq('ws_id', wsId)
      .eq('provider', 'google')
      .or(
        `google_event_id.like.${master}*,external_event_id.like.${master}*,scheduling_metadata->google_recurrence->>recurring_event_id.eq.${master}`
      )
      .order('id')
      .range(from, from + ROW_PAGE - 1);
    if (error) throw error;
    for (const id of seriesRowIdsToDelete(
      rows ?? [],
      identity,
      cutoff,
      event.source_calendar_id ?? null
    ))
      ids.add(id);
    if ((rows ?? []).length < ROW_PAGE) break;
  }
  const list = [...ids];
  for (let from = 0; from < list.length; from += ROW_PAGE) {
    const { error } = await sbAdmin
      .from('workspace_calendar_events')
      .delete()
      .eq('ws_id', wsId)
      .in('id', list.slice(from, from + ROW_PAGE));
    if (error) throw error;
  }
  return list.length;
}

/** Handles `?scope=future|all` on a Google-synced recurring occurrence.
 * Returns null for the default single-occurrence delete. */
export async function seriesDelete(
  request: Request,
  access: { sbAdmin: unknown; wsId: string; userId: string },
  event: GoogleSeriesRow & { source_calendar_id?: string | null },
  retained: unknown
): Promise<Response | null> {
  const scope = parseSeriesDeleteScope(request);
  if (scope === null)
    return failure(400, 'Invalid delete scope', 'INVALID_SCOPE');
  if (scope === 'this') return null;
  // Recoverable-operation modes journal every Google write; series writes
  // have no journal entry yet, so they are refused rather than bypassing it.
  if (googleColorOperationModeEnabled() || retained)
    return unsupportedProviderSaga();
  const identity = googleSeriesIdentity(event);
  if (!identity)
    return failure(
      422,
      'This event is not part of a recurring series',
      'SERIES_SCOPE_UNAVAILABLE'
    );
  const sbAdmin = access.sbAdmin as TypedSupabaseClient;
  let result: Awaited<ReturnType<typeof deleteGoogleSeriesScope>>;
  try {
    const source = await resolveCalendarSourceForEvent({
      sbAdmin: sbAdmin as never,
      wsId: access.wsId,
      userId: access.userId,
      event,
    });
    if (source.provider !== 'google' || !source.accessToken)
      return failure(
        400,
        'Calendar source is unavailable or read-only',
        'SOURCE_UNAVAILABLE'
      );
    const calendar = google.calendar({
      version: 'v3',
      auth: createGoogleAuthClient(source),
    });
    result = await deleteGoogleSeriesScope({ calendar, identity, scope });
  } catch (error) {
    if (error instanceof SeriesDeleteError)
      return failure(error.status, error.message, error.code);
    const status = providerStatus(error);
    if (status === 412)
      return failure(
        409,
        'The series changed in Google Calendar. Refresh and try again',
        'SERIES_CHANGED'
      );
    if (
      error instanceof Error &&
      error.message.toLowerCase().includes('source is unavailable or read-only')
    )
      return failure(400, error.message, 'SOURCE_UNAVAILABLE');
    console.error('Calendar series delete failed', {
      wsId: access.wsId,
      eventId: event.id,
      status,
    });
    return failure(
      502,
      'Could not delete the recurring event in Google Calendar',
      'PROVIDER_FAILED'
    );
  }
  // Google is already changed. A local failure is reported as such: the
  // next sync removes the cancelled occurrences, so the client keeps them
  // hidden instead of restoring them.
  try {
    const deletedCount = await deleteLocalSeriesRows(
      sbAdmin,
      access.wsId,
      identity,
      result.cutoff,
      event
    );
    return NextResponse.json({
      message: 'Event deleted successfully',
      ...result,
      deletedCount,
      localCleanup: 'done',
    });
  } catch (error) {
    console.error('Calendar series local cleanup failed', {
      wsId: access.wsId,
      eventId: event.id,
      code: (error as { code?: unknown })?.code,
    });
    return NextResponse.json({
      message: 'Event deleted in Google Calendar; it will disappear after sync',
      ...result,
      deletedCount: 0,
      localCleanup: 'deferred',
    });
  }
}
