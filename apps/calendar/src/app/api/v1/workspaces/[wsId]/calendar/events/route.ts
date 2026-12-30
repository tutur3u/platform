import { createShownEventsFilter } from '@tuturuuu/utils/calendar-shown-events';
import {
  MAX_CALENDAR_EVENT_DESCRIPTION_LENGTH,
  MAX_CALENDAR_EVENT_TITLE_LENGTH,
  MAX_SEARCH_LENGTH,
} from '@tuturuuu/utils/constants';
import { googleColorCompatibilityValue } from '@tuturuuu/utils/google-calendar-colors';
import { MeetingInvitationInputSchema } from '@tuturuuu/utils/meeting-invitations';
import { NextResponse } from 'next/server';
import { withPrivateCalendarResponse } from '@/lib/private-calendar-response';
import { z } from 'zod';
import {
  createInvitedMeeting,
  MeetingCreateError,
} from '@/lib/calendar/create-invited-meeting';
import { DefaultCalendarEventColorSchema } from '@/lib/calendar/event-color';
import { readInvitedEventsForPersonalCalendar } from '@/lib/calendar/invitations/invited-events-read';
import { deduplicateCalendarEvents } from '@/lib/calendar/event-deduplication';
import { parseCalendarEventRead } from '@/lib/calendar/event-read-pagination';
import { hydrateEventSourceColors } from '@/lib/calendar/event-source-colors';
import { eventTextErrorResponse } from '@/lib/calendar/event-text';
import {
  GoogleColorChoiceError,
  GoogleProviderColorChoiceSchema,
} from '@/lib/calendar/google-color-choices';
import { ColorOperationError } from '@/lib/calendar/google-color-operations/protocol';
import {
  handleProviderSagaCreate,
  unsupportedProviderSaga,
} from '@/lib/calendar/google-color-operations/provider-saga-routes';
import { getCalendarRetainedGeneration } from '@/lib/calendar/google-color-operations/retained-generation-request-access';
import {
  googleColorOperationModeEnabled,
  operationFailure,
} from '@/lib/calendar/google-color-operations/route-handlers';
import { refreshOwnedGoogleSourceColor } from '@/lib/calendar/google-source-color-refresh';
import { logCalendarFailure } from '@/lib/calendar/log-failure';
import { getProviderSyncFields } from '@/lib/calendar/provider-sync-fields';
import { accessibleTaskIds } from '@/lib/calendar/schedule-source-access';
import { createProviderEvent } from '@/lib/calendar/provider-writes';
import {
  type ResolvedCalendarSource,
  resolveCalendarSource,
} from '@/lib/calendar/source-resolver';
import {
  getCalendarSyncPreferences,
  resolveOutboundSyncSource,
} from '@/lib/calendar/sync-preferences';
import { authorizeCalendarEventManagement } from '@/lib/calendar-event-permission';
import {
  decryptEventsFromStorage,
  encryptEventForStorage,
  getWorkspaceKeyForWrite,
} from '@/lib/workspace-encryption';

const CalendarSourceSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('tuturuuu'),
    workspaceCalendarId: z.guid().optional().nullable(),
  }),
  z.object({
    provider: z.literal('google'),
    connectionId: z.guid(),
  }),
  z.object({
    provider: z.literal('microsoft'),
    connectionId: z.guid(),
  }),
]);

const CreateEventSchema = z.object({
  title: z.string().min(1).max(MAX_CALENDAR_EVENT_TITLE_LENGTH),
  description: z
    .string()
    .max(MAX_CALENDAR_EVENT_DESCRIPTION_LENGTH)
    .nullable()
    .optional(),
  location: z.string().max(MAX_SEARCH_LENGTH).nullable().optional(),
  start_at: z.string().datetime(),
  end_at: z.string().datetime(),
  color: DefaultCalendarEventColorSchema,
  providerColor: GoogleProviderColorChoiceSchema.optional(),
  locked: z.boolean().optional(),
  task_id: z.guid().nullable().optional(),
  source: CalendarSourceSchema.optional(),
  invitation: MeetingInvitationInputSchema.optional(),
  requestId: z.uuidv7().optional(),
});

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

async function get(request: Request, { params }: Params) {
  const access = await authorizeCalendarEventManagement(
    request,
    (await params).wsId,
    { allowCliRead: true, allowMeetPersonalRead: true }
  );
  if ('error' in access) return access.error;
  const { sbAdmin, wsId, userId } = access;

  let read: ReturnType<typeof parseCalendarEventRead>;
  try {
    read = parseCalendarEventRead(new URL(request.url).searchParams);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Invalid calendar range',
      },
      { status: 400 }
    );
  }

  try {
    // Query events that overlap with the requested date range
    // Event overlaps if: event_start < end_at AND event_end > start_at
    const query = () =>
      sbAdmin
        .from('workspace_calendar_events')
        .select('*')
        .eq('ws_id', wsId)
        .lt('start_at', read.end_at) // Event starts before range ends
        .gt('end_at', read.start_at) // Event ends after range starts
        .order('start_at', { ascending: true })
        .order('id', { ascending: true });

    // Year views can exceed PostgREST's 1,000-row response limit.
    const filterShown = createShownEventsFilter(() => sbAdmin, wsId);
    const events: NonNullable<Awaited<ReturnType<typeof query>>['data']> = [];
    const { pageSize } = read;
    const rowLimit =
      pageSize === undefined ? 1000 : Math.max(pageSize + 1, 200);
    let cursor: { start_at: string | null; id: string } | undefined =
      read.cursor;
    for (;;) {
      let page = query();
      if (cursor) {
        const start = JSON.stringify(cursor.start_at);
        const id = JSON.stringify(cursor.id);
        page = page.or(
          `start_at.gt.${start},and(start_at.eq.${start},id.gt.${id})`
        );
      }
      const { data, error } = await page.limit(rowLimit);
      if (error) throw error;
      events.push(...(await filterShown(data ?? [])));
      if (!data || data.length < rowLimit) break;
      if (pageSize !== undefined && events.length > pageSize) break;
      cursor = data.at(-1);
    }

    // A page is counted, cut and continued by the events it shows.
    let nextCursor: string | null = null;
    if (pageSize !== undefined && events.length > pageSize) {
      events.length = pageSize;
      const last = events[pageSize - 1]!;
      nextCursor = JSON.stringify({ start_at: last.start_at, id: last.id });
    }

    // Decrypt encrypted events
    const decryptedEvents = deduplicateCalendarEvents(
      await decryptEventsFromStorage(events || [], wsId)
    );

    const ownEvents = await hydrateEventSourceColors({
      sbAdmin,
      wsId,
      userId,
      events: decryptedEvents,
    });
    // Invitations from other workspaces join the first page of the viewer's
    // personal Calendar.
    const invitedEvents = read.cursor
      ? []
      : await readInvitedEventsForPersonalCalendar({
          sbAdmin,
          wsId,
          userId,
          startAt: read.start_at,
          endAt: read.end_at,
        });
    const hydratedEvents = invitedEvents.length
      ? [...ownEvents, ...invitedEvents]
      : ownEvents;
    return NextResponse.json({
      data: hydratedEvents,
      count: hydratedEvents.length,
      ...(read.pageSize === undefined
        ? {}
        : { has_more: nextCursor !== null, next_cursor: nextCursor }),
    });
  } catch (error) {
    logCalendarFailure('Calendar events API error', error, { wsId });
    return NextResponse.json(
      { error: 'An error occurred while processing your request' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request, { params }: Params) {
  const access = await authorizeCalendarEventManagement(
    request,
    (await params).wsId
  );
  if ('error' in access) return access.error;
  const { sbAdmin, wsId, userId } = access;

  try {
    const body = await request.json();
    const event = CreateEventSchema.parse(body);
    // The event row is written with the service role, so the linked task must
    // be one the caller may read; an unknown id gets the same answer.
    if (
      event.task_id &&
      !(
        await accessibleTaskIds({ sbAdmin, userId, wsId }, [event.task_id])
      ).has(event.task_id)
    )
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    if (event.providerColor && !googleColorOperationModeEnabled())
      return unsupportedProviderSaga();
    if (event.providerColor && body.color !== undefined)
      throw new GoogleColorChoiceError(
        'Choose either native color or provider color'
      );
    const source = await resolveCalendarSource({
      sbAdmin,
      wsId,
      userId,
      source: event.source ?? null,
    });
    if (
      event.providerColor &&
      (source.provider !== 'google' ||
        source.connectionId !== event.providerColor.connectionId)
    )
      throw new GoogleColorChoiceError(
        'Color choice does not belong to the selected Google calendar'
      );
    const retained = event.requestId
      ? await getCalendarRetainedGeneration(request, wsId, event.requestId)
      : null;
    if (googleColorOperationModeEnabled() || retained) {
      if (event.invitation || source.provider === 'microsoft')
        return unsupportedProviderSaga();
      if (source.provider === 'google')
        return handleProviderSagaCreate({
          request,
          rawWsId: wsId,
          wsId,
          sbAdmin,
          source,
          event,
        });
      if (
        retained ||
        (await resolveOutboundSyncSource({ sbAdmin, wsId, userId }))
      )
        return unsupportedProviderSaga();
    }
    if (event.invitation) {
      if (!event.requestId)
        return NextResponse.json(
          { error: 'A meeting request ID is required' },
          { status: 400 }
        );
      const created = await createInvitedMeeting({
        sbAdmin,
        wsId,
        userId,
        source,
        input: {
          ...event,
          invitation: event.invitation,
          requestId: event.requestId,
        },
      });
      return NextResponse.json(created, {
        status: 201,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    // Encrypt before anything is sent to a provider: a workspace whose key
    // cannot be used refuses the event. The lookup never creates a key, so
    // text is encrypted only where encryption was turned on.
    const encryptedFields = await encryptEventForStorage(
      wsId,
      {
        title: event.title || '',
        description: event.description || '',
        location: event.location,
      },
      await getWorkspaceKeyForWrite(wsId)
    );
    const syncPreferences = await getCalendarSyncPreferences({
      sbAdmin,
      wsId,
      userId,
    });

    const providerWriteEvent = {
      title: event.title,
      description: event.description ?? '',
      location: event.location ?? '',
      start_at: event.start_at,
      end_at: event.end_at,
      color: event.color,
      providerColor: event.providerColor,
    };
    let providerSource: ResolvedCalendarSource = source;
    let providerWriteError: unknown = null;
    let providerResult: Awaited<ReturnType<typeof createProviderEvent>> = null;

    if (source.provider !== 'tuturuuu') {
      providerResult = await createProviderEvent({
        source,
        event: providerWriteEvent,
      });
    } else {
      const outboundSource = await resolveOutboundSyncSource({
        sbAdmin,
        wsId,
        userId,
      });

      if (outboundSource) {
        providerSource = outboundSource;
        try {
          providerResult = await createProviderEvent({
            source: outboundSource,
            event: providerWriteEvent,
          });
        } catch (error) {
          providerWriteError = error;
          logCalendarFailure('Failed to mirror native calendar event', error, {
            wsId,
            provider: outboundSource.provider,
          });
        }
      }
    }

    if (providerResult?.googleSourceColor)
      await refreshOwnedGoogleSourceColor({
        sbAdmin,
        wsId,
        source: providerSource,
        background: providerResult.googleSourceColor,
      });
    const provider =
      providerResult?.provider ??
      (source.provider === 'tuturuuu' ? 'tuturuuu' : source.provider);
    const externalCalendarId = providerResult?.externalCalendarId ?? null;
    const externalEventId = providerResult?.externalEventId ?? null;
    const sourceCalendarId =
      providerResult && providerSource.provider !== 'tuturuuu'
        ? providerSource.workspaceCalendarId
        : source.workspaceCalendarId;

    const { data, error } = await (sbAdmin as any)
      .from('workspace_calendar_events')
      .insert({
        title: encryptedFields.title,
        description: encryptedFields.description,
        location: encryptedFields.location,
        start_at: event.start_at,
        end_at: event.end_at,
        color: providerResult?.googleColor
          ? googleColorCompatibilityValue(providerResult.googleColor.color_id)
          : event.color,
        ...(providerResult?.googleColor
          ? {
              scheduling_metadata: { google_color: providerResult.googleColor },
            }
          : {}),
        locked: event.locked || false,
        task_id: event.task_id ?? null,
        ws_id: wsId,
        is_encrypted: encryptedFields.is_encrypted,
        provider,
        source_calendar_id: sourceCalendarId,
        external_calendar_id: externalCalendarId,
        external_event_id: externalEventId,
        google_calendar_id: provider === 'google' ? externalCalendarId : null,
        google_event_id: provider === 'google' ? externalEventId : null,
        ...getProviderSyncFields({
          error: providerWriteError,
          settingsAvailable: syncPreferences.settingsAvailable,
          synced: !!providerResult,
        }),
      })
      .select()
      .single();

    if (error) throw error;

    // Return decrypted data to client
    return NextResponse.json(
      {
        ...data,
        title: event.title || '',
        description: event.description || '',
        location: event.location,
      },
      { status: 201 }
    );
  } catch (error) {
    const textFailure = eventTextErrorResponse(error);
    if (textFailure) return textFailure;
    if (error instanceof ColorOperationError) return operationFailure(error);
    if (error instanceof SyntaxError)
      return NextResponse.json(
        { error: 'Invalid JSON payload' },
        { status: 400 }
      );
    if (error instanceof GoogleColorChoiceError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    if (error instanceof MeetingCreateError)
      return NextResponse.json(
        { error: error.message },
        {
          status: error.status,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid request data', details: error.issues },
        { status: 400 }
      );
    }
    const message =
      error instanceof Error ? error.message : 'Calendar event creation failed';
    const isSourceError = message.toLowerCase().includes('calendar source');
    console.error('Calendar events API error', { wsId });
    return NextResponse.json(
      {
        error: isSourceError
          ? message
          : 'An error occurred while processing your request',
      },
      { status: isSourceError ? 400 : 500 }
    );
  }
}

export const GET = withPrivateCalendarResponse(get);
