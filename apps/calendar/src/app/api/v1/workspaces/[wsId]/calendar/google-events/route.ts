import {
  MAX_CALENDAR_EVENT_DESCRIPTION_LENGTH,
  MAX_CALENDAR_EVENT_TITLE_LENGTH,
  MAX_SEARCH_LENGTH,
} from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  addGoogleEvent,
  GoogleAddError,
  listGoogleAddCalendars,
  mayAddToGoogle,
} from '@/lib/calendar/google-add';
import { logCalendarFailure } from '@/lib/calendar/log-failure';
import { authorizeCalendarEventManagement } from '@/lib/calendar-event-permission';
import { PRIVATE_CALENDAR_CACHE_CONTROL } from '@/lib/private-calendar-response';

const MAX_DURATION_MS = 31 * 24 * 60 * 60 * 1000;

// The database cannot store a zero character or half of a character pair, and
// that must not show only after Google has the event.
const storable = (value: string) =>
  !value.includes('\u0000') && !/[\uD800-\uDFFF]/u.test(value);
const text = (max: number) => z.string().max(max).refine(storable);

// Strict: guests, invitations and every other field are refused, not ignored.
const addSchema = z
  .strictObject({
    requestId: z.string().regex(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/),
    connectionId: z.guid(),
    title: text(MAX_CALENDAR_EVENT_TITLE_LENGTH).refine(
      (value) => value.trim() !== ''
    ),
    description: text(MAX_CALENDAR_EVENT_DESCRIPTION_LENGTH).optional(),
    location: text(MAX_SEARCH_LENGTH).optional(),
    start_at: z.string().datetime(),
    end_at: z.string().datetime(),
  })
  .refine(({ start_at, end_at }) => {
    const duration = Date.parse(end_at) - Date.parse(start_at);
    return duration > 0 && duration <= MAX_DURATION_MS;
  });

type Params = { params: Promise<{ wsId: string }> };

function answer(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': PRIVATE_CALENDAR_CACHE_CONTROL },
  });
}

function refusal({ code, message, status }: GoogleAddError) {
  return answer({ code, error: message }, status);
}

/** The Google calendars the caller can add events to with POST. */
export async function GET(request: Request, { params }: Params) {
  const access = await authorizeCalendarEventManagement(
    request,
    (await params).wsId
  );
  if ('error' in access) return access.error;
  const { sbAdmin, wsId, userId } = access;
  if (!mayAddToGoogle(userId)) return answer({ error: 'Not found' }, 404);

  try {
    return answer({
      calendars: await listGoogleAddCalendars({ sbAdmin, wsId, userId }),
    });
  } catch (error) {
    logCalendarFailure('Listing Google calendars failed', error, { wsId });
    return answer({ error: 'Failed to load calendars' }, 500);
  }
}

/** Adds one event to the caller's own Google calendar. Safe to repeat. */
export async function POST(request: Request, { params }: Params) {
  const access = await authorizeCalendarEventManagement(
    request,
    (await params).wsId
  );
  if ('error' in access) return access.error;
  const { sbAdmin, wsId, userId } = access;
  if (!mayAddToGoogle(userId)) return answer({ error: 'Not found' }, 404);

  const input = addSchema.safeParse(await request.json().catch(() => null));
  if (!input.success)
    return answer({ code: 'INVALID_REQUEST', error: 'Invalid event' }, 400);

  try {
    return answer(
      await addGoogleEvent({ sbAdmin, wsId, userId, input: input.data })
    );
  } catch (error) {
    if (error instanceof GoogleAddError) return refusal(error);
    logCalendarFailure('Adding a Google event failed', error, { wsId });
    return refusal(new GoogleAddError('NOT_CONFIRMED'));
  }
}
