import type { calendar_v3 } from '@tuturuuu/google';

/** Wire values shared with the native series API. */
export type SeriesDeleteScope = 'this' | 'future' | 'all';

export type GoogleOccurrenceStart = { dateTime: string } | { date: string };

export type GoogleSeriesIdentity = {
  masterId: string;
  calendarId: string;
  cut: GoogleOccurrenceStart;
};

export type GoogleSeriesRow = {
  id?: string;
  provider?: string | null;
  start_at?: string | null;
  google_event_id?: string | null;
  external_event_id?: string | null;
  google_calendar_id?: string | null;
  external_calendar_id?: string | null;
  scheduling_metadata?: unknown;
  source_calendar_id?: string | null;
};

export class SeriesDeleteError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
  }
}

// Google ids are base32hex; split series (`<id>_R<YYYYMMDDTHHMMSS>`) and
// imported invitations add underscores. Excluding PostgREST's reserved
// characters keeps the id safe to embed in a filter expression.
export const GOOGLE_MASTER_ID = /^[A-Za-z0-9_]{1,1024}$/;
// Expanded instances are `<master>_<YYYYMMDD>` or `<master>_<YYYYMMDDTHHMMSSZ>`.
const INSTANCE_ID = /^(.+)_(\d{8})(?:T(\d{6})Z)?$/;

export function parseSeriesDeleteScope(
  request: Request
): SeriesDeleteScope | null {
  const raw = new URL(request.url).searchParams.get('scope');
  if (raw === null || raw === '' || raw === 'this') return 'this';
  return raw === 'future' || raw === 'all' ? raw : null;
}

function recurrenceMetadata(row: GoogleSeriesRow) {
  const metadata = row.scheduling_metadata;
  if (!metadata || typeof metadata !== 'object') return null;
  const value = (metadata as Record<string, unknown>).google_recurrence;
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

function fromInstanceSuffix(
  date: string,
  time: string | undefined
): GoogleOccurrenceStart {
  const day = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  if (!time) return { date: day };
  return {
    dateTime: `${day}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`,
  };
}

/** The Google series a synced row expands from, and its original start. */
export function googleSeriesIdentity(
  row: GoogleSeriesRow
): GoogleSeriesIdentity | null {
  if (row.provider !== 'google') return null;
  const calendarId = row.external_calendar_id ?? row.google_calendar_id;
  if (!calendarId) return null;
  const eventId = row.external_event_id ?? row.google_event_id ?? '';
  const instance = INSTANCE_ID.exec(eventId);
  const metadata = recurrenceMetadata(row);
  const recorded = metadata?.recurring_event_id;
  const masterId =
    typeof recorded === 'string' && recorded ? recorded : instance?.[1];
  if (!masterId || !GOOGLE_MASTER_ID.test(masterId)) return null;
  const original = metadata?.original_start_time as
    | Record<string, unknown>
    | undefined;
  let cut: GoogleOccurrenceStart | null = null;
  if (typeof original?.date_time === 'string')
    cut = { dateTime: original.date_time };
  else if (typeof original?.date === 'string') cut = { date: original.date };
  else if (instance?.[1] === masterId)
    cut = fromInstanceSuffix(instance[2]!, instance[3]);
  else if (row.start_at) cut = { dateTime: row.start_at };
  return cut ? { masterId, calendarId, cut } : null;
}

function startMs(start: GoogleOccurrenceStart) {
  return Date.parse(
    'date' in start ? `${start.date}T00:00:00Z` : start.dateTime
  );
}

function compactDate(ms: number) {
  return new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
}

function compactUtc(ms: number) {
  return `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

function untilMs(value: string) {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(
    value
  );
  if (!match) return Number.NaN;
  const [, y, mo, d, h = '00', mi = '00', se = '00'] = match;
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${se}Z`);
}

/** Ends every RRULE just before `cut` (UNTIL is inclusive) without ever
 * extending an earlier UNTIL. All-day series keep a DATE-valued UNTIL,
 * matching their DATE start. RDATE values at or after the cut are dropped
 * so they cannot reopen the trimmed tail (local TZID values are compared by
 * date). Returns null when the series has no RRULE. */
export function trimGoogleRecurrence(
  lines: readonly string[],
  cut: GoogleOccurrenceStart
): string[] | null {
  const cutMs = startMs(cut);
  if (Number.isNaN(cutMs)) return null;
  const until =
    'date' in cut ? compactDate(cutMs - 86_400_000) : compactUtc(cutMs - 1000);
  const cutDay = compactDate(cutMs);
  let hasRule = false;
  const trimmed: string[] = [];
  for (const line of lines) {
    if (/^RRULE:/i.test(line)) {
      hasRule = true;
      const parts = line.slice(6).split(';').filter(Boolean);
      const existing = parts.find((part) => /^UNTIL=/i.test(part));
      const earlier = existing && untilMs(existing.slice(6)) <= untilMs(until);
      const kept = parts.filter((part) => !/^(UNTIL|COUNT)=/i.test(part));
      trimmed.push(
        `RRULE:${[...kept, earlier ? existing : `UNTIL=${until}`].join(';')}`
      );
      continue;
    }
    if (/^RDATE[;:]/i.test(line)) {
      const separator = line.indexOf(':');
      const kept = line
        .slice(separator + 1)
        .split(',')
        .filter((value) =>
          /Z$/i.test(value)
            ? untilMs(value) < cutMs
            : value.slice(0, 8) < cutDay
        );
      if (kept.length)
        trimmed.push(`${line.slice(0, separator + 1)}${kept.join(',')}`);
      continue;
    }
    trimmed.push(line);
  }
  return hasRule ? trimmed : null;
}

function providerStatus(error: unknown) {
  const value = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  const status = value?.response?.status ?? value?.code ?? value?.status;
  return typeof status === 'number' ? status : null;
}

function alreadyGone(error: unknown) {
  const status = providerStatus(error);
  return status === 404 || status === 410;
}

const TAIL_PAGE_SIZE = 2500;
const TAIL_PAGE_LIMIT = 4;

function eventStart(
  value: calendar_v3.Schema$EventDateTime | undefined | null
): GoogleOccurrenceStart | null {
  if (value?.dateTime) return { dateTime: value.dateTime };
  if (value?.date) return { date: value.date };
  return null;
}

function sameLines(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

/** Deletes modified occurrences whose original start is at or after the
 * cut; they can outlive a shortened rule. Listing every instance (not a
 * time window) also finds occurrences moved before the cut. */
async function deleteTailExceptions(
  calendar: Pick<calendar_v3.Calendar, 'events'>,
  identity: GoogleSeriesIdentity,
  cutMs: number
) {
  const { calendarId, masterId } = identity;
  let pageToken: string | undefined;
  for (let page = 0; page < TAIL_PAGE_LIMIT; page++) {
    const { data } = await calendar.events.instances({
      calendarId,
      eventId: masterId,
      maxResults: TAIL_PAGE_SIZE,
      pageToken,
    });
    for (const item of data.items ?? []) {
      const original = eventStart(item.originalStartTime);
      if (!item.id || !original || startMs(original) < cutMs) continue;
      try {
        await calendar.events.delete({
          calendarId,
          eventId: item.id,
          sendUpdates: 'all',
        });
      } catch (error) {
        if (!alreadyGone(error)) throw error;
      }
    }
    pageToken = data.nextPageToken ?? undefined;
    if (!pageToken) return;
  }
  console.warn('Calendar series tail cleanup stopped at the page limit', {
    pages: TAIL_PAGE_LIMIT,
  });
}

/** Applies a series-scoped delete in Google. `future` from the first
 * occurrence deletes the whole series, as Google Calendar does. A master
 * Google cannot find (404) changes nothing: the connection may simply not
 * see it. A master Google reports deleted (410 or cancelled) needs no
 * provider write. Returns the effective scope and, for `future`, the ISO
 * cutoff for local rows. */
export async function deleteGoogleSeriesScope(args: {
  calendar: Pick<calendar_v3.Calendar, 'events'>;
  identity: GoogleSeriesIdentity;
  scope: Exclude<SeriesDeleteScope, 'this'>;
}): Promise<{ scope: 'future' | 'all'; cutoff: string | null }> {
  const { calendar, identity } = args;
  const { calendarId, masterId, cut } = identity;
  const cutMs = startMs(cut);
  if (Number.isNaN(cutMs))
    throw new SeriesDeleteError(
      'This occurrence has no usable start time',
      422,
      'SERIES_SCOPE_UNAVAILABLE'
    );
  const cutoff = new Date(cutMs).toISOString();
  let master: calendar_v3.Schema$Event;
  try {
    master = (await calendar.events.get({ calendarId, eventId: masterId }))
      .data;
  } catch (error) {
    if (providerStatus(error) === 410)
      return args.scope === 'all'
        ? { scope: 'all', cutoff: null }
        : { scope: 'future', cutoff };
    if (providerStatus(error) === 404)
      throw new SeriesDeleteError(
        'The recurring series was not found in Google Calendar. Refresh and try again',
        409,
        'SERIES_NOT_FOUND'
      );
    throw error;
  }
  if (master.status === 'cancelled')
    return args.scope === 'all'
      ? { scope: 'all', cutoff: null }
      : { scope: 'future', cutoff };
  const masterStart = eventStart(master.start);
  const scope =
    args.scope === 'future' && masterStart && cutMs <= startMs(masterStart)
      ? 'all'
      : args.scope;
  if (scope === 'all') {
    try {
      await calendar.events.delete({
        calendarId,
        eventId: masterId,
        sendUpdates: 'all',
      });
    } catch (error) {
      if (!alreadyGone(error)) throw error;
    }
    return { scope: 'all', cutoff: null };
  }
  const current = master.recurrence ?? [];
  // With COUNT plus RDATE, the cut may lie after the counted occurrences;
  // replacing COUNT with UNTIL would then lengthen the rule.
  if (
    current.some((line) => /^RRULE:.*\bCOUNT=/i.test(line)) &&
    current.some((line) => /^RDATE[;:]/i.test(line))
  )
    throw new SeriesDeleteError(
      'Delete this series in Google Calendar',
      422,
      'SERIES_SCOPE_UNAVAILABLE'
    );
  const recurrence = trimGoogleRecurrence(current, cut);
  if (!recurrence)
    throw new SeriesDeleteError(
      'This event is not part of a recurring series',
      422,
      'SERIES_SCOPE_UNAVAILABLE'
    );
  // A retry after a partial failure finds the rule already trimmed; skip a
  // second update notification to guests.
  if (!sameLines(current, recurrence))
    await calendar.events.patch(
      {
        calendarId,
        eventId: masterId,
        sendUpdates: 'all',
        requestBody: { recurrence },
      },
      master.etag ? { headers: { 'If-Match': master.etag } } : undefined
    );
  // The rule is already trimmed; a leftover modified occurrence returns via
  // sync rather than turning the completed delete into a failure.
  try {
    await deleteTailExceptions(calendar, identity, cutMs);
  } catch (error) {
    console.warn('Calendar series tail cleanup incomplete', {
      status: providerStatus(error),
    });
  }
  return { scope: 'future', cutoff };
}

/** Local rows of the series (from `cutoff`, when given) in this calendar. */
export function seriesRowIdsToDelete(
  rows: readonly GoogleSeriesRow[],
  identity: GoogleSeriesIdentity,
  cutoff: string | null,
  sourceCalendarId: string | null = null
) {
  const cutMs = cutoff ? Date.parse(cutoff) : null;
  return rows.flatMap((row) => {
    if (!row.id) return [];
    // Another member's connection to the same Google calendar keeps its rows.
    if (
      sourceCalendarId &&
      row.source_calendar_id &&
      row.source_calendar_id !== sourceCalendarId
    )
      return [];
    const own = googleSeriesIdentity(row);
    if (
      !own ||
      own.masterId !== identity.masterId ||
      own.calendarId !== identity.calendarId
    )
      return [];
    if (cutMs !== null && startMs(own.cut) < cutMs) return [];
    return [row.id];
  });
}
