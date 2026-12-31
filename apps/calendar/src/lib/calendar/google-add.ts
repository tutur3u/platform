import { createHash, randomUUID } from 'node:crypto';
import { type calendar_v3, google } from '@tuturuuu/google';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { coordinate, coordinationKey } from '@tuturuuu/utils/coordination';
import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@tuturuuu/utils/encryption/event-text-limits';
import {
  decryptEventFromStorage,
  encryptEventForStorage,
  getWorkspaceKeyForWrite,
} from '@/lib/workspace-encryption';
import { logCalendarFailure } from './log-failure';
import { getProviderSyncFields } from './provider-sync-fields';
import { createGoogleAuthClient, providerErrorStatus } from './provider-writes';
import {
  CalendarSourceUnavailableError,
  type CalendarSourceValue,
  listCalendarSourceOptions,
  resolveCalendarSource,
} from './source-resolver';

const REFUSALS = {
  CALENDAR_UNAVAILABLE: [409, 'This calendar can no longer be used'],
  EVENT_DELETED: [409, 'This event was saved and has been deleted since'],
  EVENT_TEXT_TOO_LONG: [409, 'The text of this event is too long'],
  GOOGLE_REFUSED: [422, 'Google did not accept this event'],
  ID_USED: [409, 'This request was already used for another event'],
  NOT_CONFIRMED: [503, 'It is not certain that this event was saved'],
  STILL_SAVING: [409, 'This event is being saved'],
} as const;

export class GoogleAddError extends Error {
  readonly status: number;

  constructor(readonly code: keyof typeof REFUSALS) {
    super(REFUSALS[code][1]);
    this.status = REFUSALS[code][0];
  }
}

export interface GoogleAddInput {
  requestId: string;
  connectionId: string;
  title: string;
  description?: string;
  location?: string;
  start_at: string;
  end_at: string;
}

type Caller = { sbAdmin: TypedSupabaseClient; wsId: string; userId: string };

const GOOGLE_REQUEST = { retry: false, timeout: 10_000 };
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * The main calendar of a Google account carries the account's e-mail address
 * as its id. Both values are the stored ones, never something a caller sent.
 */
function isMainGoogleCalendar(source: CalendarSourceValue) {
  if (source.provider !== 'google') return false;
  const email = source.accountEmail?.trim().toLowerCase();
  return !!email && source.externalCalendarId.trim().toLowerCase() === email;
}

// While Google's writes go through recoverable operations, nothing else may
// write there.
const isPaused = () =>
  process.env.CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED === 'true';

/**
 * Who may use this already: `everyone`, or user ids separated by commas.
 * Without the setting nobody can.
 */
export function mayAddToGoogle(userId: string) {
  const allowed = (process.env.CALENDAR_GOOGLE_ADD_FOR ?? '')
    .split(',')
    .map((entry) => entry.trim());
  return allowed.includes('everyone') || allowed.includes(userId);
}

/** The calendars the caller can add to: their own accounts' main calendars. */
export async function listGoogleAddCalendars(caller: Caller) {
  if (isPaused()) return [];
  const options = await listCalendarSourceOptions(caller);
  return options.flatMap((option) =>
    option.provider === 'google' && isMainGoogleCalendar(option)
      ? {
          connectionId: option.connectionId,
          name: option.label,
          accountEmail: option.accountEmail,
          color: option.color,
        }
      : []
  );
}

async function resolveMainCalendar(caller: Caller, connectionId: string) {
  if (isPaused()) throw new GoogleAddError('CALENDAR_UNAVAILABLE');
  try {
    const source = await resolveCalendarSource({
      ...caller,
      source: { provider: 'google', connectionId },
    });
    if (source.provider === 'google' && isMainGoogleCalendar(source))
      return source;
  } catch (error) {
    if (!(error instanceof CalendarSourceUnavailableError)) throw error;
  }
  throw new GoogleAddError('CALENDAR_UNAVAILABLE');
}

/**
 * Adds one event to the main calendar of the caller's own Google account. The
 * event's id at Google comes from the workspace, the person and their request,
 * so repeating a request finds the first event instead of adding another.
 */
export async function addGoogleEvent({
  input,
  ...caller
}: Caller & { input: GoogleAddInput }) {
  const { sbAdmin, wsId, userId } = caller;
  const source = await resolveMainCalendar(caller, input.connectionId);
  const text = {
    title: input.title,
    description: input.description ?? '',
    location: input.location ?? '',
  };
  const start = new Date(input.start_at).toISOString();
  const end = new Date(input.end_at).toISOString();
  const eventId = digest(['google-add-v1', wsId, userId, input.requestId]);
  const content = digest([source.connectionId, text, start, end]);

  // Everything that can fail on our side comes before the call to Google.
  const fields = await encryptEventForStorage(
    wsId,
    text,
    await getWorkspaceKeyForWrite(wsId)
  );
  const stored = clampWorkspaceCalendarPlaintextForEncryptedStorage(text);
  if (
    fields.is_encrypted &&
    (stored.title !== text.title ||
      stored.description !== text.description ||
      stored.location !== text.location)
  )
    throw new GoogleAddError('EVENT_TEXT_TOO_LONG');

  const calendar = google.calendar({
    version: 'v3',
    auth: createGoogleAuthClient(source),
  });

  /** Ends normally only if Google has this very event of this very request. */
  async function confirm() {
    let event: calendar_v3.Schema$Event;
    try {
      event = (
        await calendar.events.get(
          { calendarId: source.externalCalendarId, eventId },
          GOOGLE_REQUEST
        )
      ).data;
    } catch (error) {
      // "Not found" can also mean that Google doesn't show a new event yet.
      if (providerErrorStatus(error) === 410)
        throw new GoogleAddError('EVENT_DELETED');
      logCalendarFailure('Google event lookup failed', error, { wsId });
      throw new GoogleAddError('NOT_CONFIRMED');
    }
    if (event.id !== eventId) throw new GoogleAddError('NOT_CONFIRMED');
    if (event.status === 'cancelled') throw new GoogleAddError('EVENT_DELETED');
    if (event.extendedProperties?.private?.tuturuuu_request_hash !== content)
      throw new GoogleAddError('ID_USED');
  }

  async function insert(firstTry: boolean) {
    try {
      const { data } = await calendar.events.insert(
        {
          calendarId: source.externalCalendarId,
          sendUpdates: 'none',
          requestBody: {
            id: eventId,
            summary: text.title,
            description: text.description,
            location: text.location,
            start: { dateTime: start },
            end: { dateTime: end },
            extendedProperties: { private: { tuturuuu_request_hash: content } },
          },
        },
        GOOGLE_REQUEST
      );
      if (data.id !== eventId) throw new GoogleAddError('NOT_CONFIRMED');
    } catch (error) {
      if (error instanceof GoogleAddError) throw error;
      const status = providerErrorStatus(error);
      // The id exists, so an earlier try arrived.
      if (status === 409) return confirm();
      logCalendarFailure('Adding a Google event failed', error, { wsId });
      const refused = !!status && status >= 400 && status < 500;
      throw new GoogleAddError(
        firstTry && refused && status !== 408
          ? 'GOOGLE_REFUSED'
          : 'NOT_CONFIRMED'
      );
    }
  }

  /**
   * The stored row of this calendar. The first sync after connecting an account
   * also stores its main calendar as "primary", which is no other calendar.
   */
  async function readStored() {
    const { data, error } = await sbAdmin
      .from('workspace_calendar_events')
      .select('*')
      .eq('ws_id', wsId)
      .eq('provider', 'google')
      .eq('external_event_id', eventId);
    if (error) throw error;
    const rows = data ?? [];
    const own = rows.find(
      (row) => row.external_calendar_id === source.externalCalendarId
    );
    if (!own && rows.some((row) => row.external_calendar_id !== 'primary'))
      throw new GoogleAddError('ID_USED');
    return own;
  }

  async function store() {
    const { data, error } = await sbAdmin
      .from('workspace_calendar_events')
      .insert({
        ws_id: wsId,
        ...fields,
        start_at: start,
        end_at: end,
        color: 'BLUE',
        locked: false,
        provider: 'google',
        source_calendar_id: source.workspaceCalendarId,
        external_calendar_id: source.externalCalendarId,
        external_event_id: eventId,
        google_calendar_id: source.externalCalendarId,
        google_event_id: eventId,
        ...getProviderSyncFields({
          error: null,
          settingsAvailable: true,
          synced: true,
        }),
      })
      .select('*')
      .single();
    if (!error) return data;
    // An earlier try or a sync that read Google meanwhile already stored it.
    if (error.code === '23505') {
      const existing = await readStored();
      if (existing) return existing;
    }
    throw error;
  }

  const lease = {
    namespace: 'meeting' as const,
    key: coordinationKey(eventId),
    owner: randomUUID(),
  };
  const acquired = await coordinate({
    ...lease,
    action: 'acquire',
    fingerprint: content,
  }).catch(() => {
    throw new GoogleAddError('NOT_CONFIRMED');
  });
  if (acquired.outcome === 'conflict') throw new GoogleAddError('ID_USED');
  if (acquired.outcome === 'busy') throw new GoogleAddError('STILL_SAVING');
  if (acquired.outcome !== 'acquired')
    throw new GoogleAddError('NOT_CONFIRMED');

  try {
    const earlier = await readStored();
    if (acquired.completed) await confirm();
    // A stored event proves an earlier try, also when the service forgot it.
    else await insert(acquired.fresh && !earlier);

    const row = earlier ?? (await store());
    // The event is saved. A lost note about it only means that a repeat asks
    // Google again.
    await coordinate({ ...lease, action: 'complete' }).catch(() => undefined);
    const event = await decryptEventFromStorage(row, wsId);
    return {
      event: {
        ...event,
        description: event.description ?? '',
        location: event.location ?? '',
      },
      connectionId: source.connectionId,
      accountEmail: source.accountEmail,
    };
  } finally {
    // Without an answer, the lease ends by itself.
    await coordinate({ ...lease, action: 'release' }).catch(() => undefined);
  }
}
