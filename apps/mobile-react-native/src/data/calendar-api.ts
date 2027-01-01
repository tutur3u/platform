import type {
  CalendarAccount,
  CalendarEvent,
  CalendarSource,
  CalendarSources,
  CalendarSeriesOccurrence,
  CalendarSwitch,
  FirstDayOfWeekPreference,
} from '../logic/calendar';
import {
  parseCalendarEvent,
  parseCalendarSeriesOccurrence,
  parseFirstDayOfWeekPreference,
} from '../logic/calendar';
import {
  asNonEmptyTrimmedString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import {
  authorized,
  type AuthorizedOptions,
  joinUrl,
  NotSentError,
} from './authorized';
import { OfflineError, type RawResponse } from './request';

export type CalendarFailure =
  /** The session ended, or the account needs its second step again. */
  | 'signInAgain'
  | 'forbidden'
  | 'rateLimited'
  | 'offline'
  | 'unavailable'
  | 'malformed'
  | 'gone'
  /** The range holds more repeating events than one answer may. */
  | 'tooLarge'
  /** A change left the phone without a clear answer, so it may be saved. */
  | 'unconfirmed'
  /** The account or workspace on screen changed. Nobody waits for this. */
  | 'stopped';

export class CalendarError extends Error {
  constructor(readonly failure: CalendarFailure) {
    super(`CalendarError(${failure})`);
    this.name = 'CalendarError';
  }
}

export interface CalendarRange {
  readonly start: Date;
  readonly end: Date;
}

export interface CalendarRows<T> {
  readonly items: readonly T[];
  /** Rows that did not arrive or that this version cannot read. */
  readonly unread: number;
}

export interface CalendarPreference {
  /** Null when the person or workspace leaves it to the phone. */
  readonly timeZone: string | null;
  readonly firstDay: FirstDayOfWeekPreference;
}

/** What the server knows about its copies of connected calendars. */
export interface CalendarCopies {
  /** When it last copied some of them; null when nobody knows. */
  readonly updatedAt: Date | null;
  /** Some calendars may be older than that, or it could not check them all. */
  readonly behind: boolean;
}

/** Every call stops with `stopped` once `signal` is aborted. */
export interface CalendarService {
  /** Single events, and each date of a series that a provider sent expanded. */
  events(
    workspaceId: string,
    range: CalendarRange,
    signal: AbortSignal
  ): Promise<CalendarRows<CalendarEvent>>;
  /** The dates of Tuturuuu's own repeating events, expanded by the server. */
  occurrences(
    workspaceId: string,
    range: CalendarRange,
    signal: AbortSignal
  ): Promise<CalendarRows<CalendarSeriesOccurrence>>;
  event(
    workspaceId: string,
    eventId: string,
    signal: AbortSignal
  ): Promise<CalendarEvent>;
  /** The calendars whose events are shown or left out. */
  sources(workspaceId: string, signal: AbortSignal): Promise<CalendarSources>;
  /** The accounts this person connected to the workspace. */
  accounts(
    workspaceId: string,
    signal: AbortSignal
  ): Promise<readonly CalendarAccount[]>;
  /** Shows or hides a calendar. Sent once, and saved when this returns. */
  setSwitch(
    workspaceId: string,
    change: CalendarSwitch,
    signal: AbortSignal
  ): Promise<void>;
  copies(workspaceId: string, signal: AbortSignal): Promise<CalendarCopies>;
  /** Null asks for the person's own preference. */
  preference(
    workspaceId: string | null,
    signal: AbortSignal
  ): Promise<CalendarPreference>;
}

const OCCURRENCE_LIMIT = 1000;

/** The Calendar app's own routes, and the calendar settings of the platform. */
export class CalendarApi implements CalendarService {
  constructor(
    private readonly options: AuthorizedOptions & {
      /** Platform origin, which owns the calendar preferences. */
      apiBase: string;
      /** Origin of the Calendar app. */
      calendarBase: string;
    }
  ) {}

  async events(workspaceId: string, range: CalendarRange, signal: AbortSignal) {
    const query = queryOf({
      start_at: range.start.toISOString(),
      end_at: range.end.toISOString(),
    });
    const body = await this.calendar(
      `${calendarPath(workspaceId)}/events?${query}`,
      signal
    );
    return rowsOf(body, (row) => {
      const event = parseCalendarEvent(row);
      if (!event.startAt) throw new CalendarError('malformed');
      return event;
    });
  }

  async occurrences(
    workspaceId: string,
    range: CalendarRange,
    signal: AbortSignal
  ) {
    const query = queryOf({
      from: range.start.toISOString(),
      to: range.end.toISOString(),
      limit: String(OCCURRENCE_LIMIT),
    });
    const body = await this.calendar(
      `${calendarPath(workspaceId)}/series?${query}`,
      signal
    );
    return rowsOf(body, (row) => {
      const occurrence = parseCalendarSeriesOccurrence(row);
      if (!occurrence.event.startAt) throw new CalendarError('malformed');
      return occurrence;
    });
  }

  async event(workspaceId: string, eventId: string, signal: AbortSignal) {
    const body = await this.calendar(
      `${calendarPath(workspaceId)}/events/${encodeURIComponent(eventId)}`,
      signal
    );
    try {
      const event = parseCalendarEvent(body);
      if (event.id === eventId && event.startAt) return event;
    } catch {
      // Falls through to the same answer as another event's.
    }
    throw new CalendarError('malformed');
  }

  async sources(workspaceId: string, signal: AbortSignal) {
    const [calendars, connections] = await Promise.all([
      this.calendar(calendarsPath(workspaceId), signal),
      this.calendar(
        `${CONNECTIONS_PATH}?${queryOf({ wsId: workspaceId })}`,
        signal
      ),
    ]);
    // Without the permission only some calendars can be switched. An answer
    // that does not say leaves the decision to the change itself.
    const own = Array.isArray(calendars.ownCalendarIds)
      ? calendars.ownCalendarIds
      : [];
    return {
      calendars: sourcesOf(calendars.calendars, 'id', 'name').map(
        ({ source }) => ({
          ...source,
          locked: calendars.canManage === false && !own.includes(source.id),
        })
      ),
      connections: sourcesOf(
        connections.connections,
        'calendar_id',
        'calendar_name'
      ).map(({ source, row }) => ({
        ...source,
        accountId: asNonEmptyTrimmedString(row.auth_token_id),
      })),
    };
  }

  async accounts(workspaceId: string, signal: AbortSignal) {
    const { accounts } = await this.calendar(
      `/api/v1/calendar/auth/accounts?${queryOf({ wsId: workspaceId })}`,
      signal
    );
    if (!Array.isArray(accounts)) throw new CalendarError('malformed');
    return accounts.map((row: unknown) => {
      const account = isRecord(row) ? row : {};
      const id = asNonEmptyTrimmedString(account.id);
      if (!id) throw new CalendarError('malformed');
      return {
        id,
        provider: asNonEmptyTrimmedString(account.provider) ?? '',
        name:
          asNonEmptyTrimmedString(account.account_email) ??
          asNonEmptyTrimmedString(account.account_name) ??
          '',
      };
    });
  }

  async setSwitch(
    workspaceId: string,
    { list, key, enabled }: CalendarSwitch,
    signal: AbortSignal
  ) {
    const own = list === 'calendars';
    const answer = await this.send(
      this.options.calendarBase,
      own ? calendarsPath(workspaceId) : CONNECTIONS_PATH,
      signal,
      // With any other field the server asks for more rights.
      own ? { id: key, is_enabled: enabled } : { id: key, isEnabled: enabled }
    );
    const body = parseBody(answer.body) ?? {};
    const row = own ? body : body.connection;
    if (!isRecord(row) || row.id !== key || row.is_enabled !== enabled) {
      throw new CalendarError('unconfirmed');
    }
  }

  async copies(workspaceId: string, signal: AbortSignal) {
    const body = await this.calendar(
      `${calendarPath(workspaceId)}/sync-status`,
      signal
    );
    const health = isRecord(body.health) ? body.health : {};
    const at = Date.parse(asNonEmptyTrimmedString(health.lastSuccessAt) ?? '');
    const names = (value: unknown) => Array.isArray(value) && value.length > 0;
    return {
      updatedAt: Number.isNaN(at) ? null : new Date(at),
      // One calendar that was copied is enough for a new time, so the time
      // alone does not say that the others were.
      behind:
        !(health.state === 'healthy' || health.state === 'syncing') ||
        names(body.failedCalendars) ||
        names(body.unavailable),
    };
  }

  async preference(workspaceId: string | null, signal: AbortSignal) {
    const path = workspaceId
      ? `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/calendar-settings`
      : '/api/v1/users/calendar-settings';
    const body = await this.read(this.options.apiBase, path, signal);
    const timeZone = asNonEmptyTrimmedString(body.timezone);
    return {
      timeZone: timeZone && timeZone !== 'auto' ? timeZone : null,
      firstDay: parseFirstDayOfWeekPreference(
        asNonEmptyTrimmedString(body.first_day_of_week)
      ),
    };
  }

  private calendar(path: string, signal: AbortSignal): Promise<JsonRecord> {
    return this.read(this.options.calendarBase, path, signal);
  }

  private async read(
    base: string,
    path: string,
    signal: AbortSignal
  ): Promise<JsonRecord> {
    const body = parseBody((await this.send(base, path, signal)).body);
    if (!body) throw new CalendarError('malformed');
    return body;
  }

  /** Reads, or with `change` saves it. Nothing is ever sent a second time. */
  private async send(
    base: string,
    path: string,
    signal: AbortSignal,
    change?: object
  ): Promise<RawResponse> {
    const goOn = goOnWhile(signal);
    goOn();
    let answer: RawResponse | null;
    try {
      answer = await authorized(
        this.options,
        joinUrl(base, path),
        change
          ? { method: 'PATCH', body: JSON.stringify(change) }
          : { method: 'GET' },
        goOn
      );
    } catch (error) {
      goOn();
      if (!(error instanceof OfflineError)) throw error;
      throw new CalendarError(
        change && !(error instanceof NotSentError) ? 'unconfirmed' : 'offline'
      );
    }
    goOn();
    if (!answer) throw new CalendarError('signInAgain');
    const failure = failureOf(answer);
    if (failure) {
      // A server that failed may have saved the change before that.
      const unclear = change && answer.status >= 500;
      throw new CalendarError(unclear ? 'unconfirmed' : failure);
    }
    return answer;
  }
}

const CONNECTIONS_PATH = '/api/v1/calendar/connections';
const calendarsPath = (workspaceId: string) =>
  `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/calendars`;

export const calendarPath = (workspaceId: string) =>
  `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/calendar`;

/** Called between two steps, so that nothing goes on for a closed account. */
export const goOnWhile = (signal: AbortSignal) => () => {
  if (signal.aborted) throw new CalendarError('stopped');
};

const queryOf = (values: Readonly<Record<string, string>>) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');

/** Headers of a refusal that says nothing about the person's rights. */
const PROTECTION_HEADERS = [
  'x-abuse-challenge',
  'x-proxy-block-reason',
  'x-vercel-mitigated',
];

/** Why an answer is a refusal; null when it is none. */
export function failureOf({
  status,
  headers,
  body,
}: RawResponse): CalendarFailure | null {
  if (status >= 200 && status < 300) return null;
  switch (status) {
    case 401:
      return 'signInAgain';
    case 403:
      if (body.includes('MFA_REQUIRED')) return 'signInAgain';
      return PROTECTION_HEADERS.some((name) => headers.get(name) !== null)
        ? 'unavailable'
        : 'forbidden';
    case 404:
      return 'gone';
    case 422:
      return body.includes('RANGE_TOO_LARGE') ? 'tooLarge' : 'unavailable';
    case 429:
      return 'rateLimited';
    default:
      return 'unavailable';
  }
}

export function parseBody(body: string): JsonRecord | null {
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function rowsOf<T>(
  body: JsonRecord,
  parseRow: (row: unknown) => T
): CalendarRows<T> {
  if (!Array.isArray(body.data)) throw new CalendarError('malformed');
  const items: T[] = [];
  for (const row of body.data) {
    try {
      items.push(parseRow(row));
    } catch {
      // One bad row does not hide the others; the caller says that it is missing.
    }
  }
  // The server may say how many rows its answer has.
  const promised = typeof body.count === 'number' ? body.count : 0;
  const expected = Math.max(promised, body.data.length);
  return { items, unread: expected - items.length };
}

/** All or nothing: a calendar that is left out would hide its events. */
function sourcesOf(
  rows: unknown,
  idName: string,
  nameName: string
): { source: CalendarSource; row: JsonRecord }[] {
  if (!Array.isArray(rows)) throw new CalendarError('malformed');
  return rows.map((value: unknown) => {
    const row = isRecord(value) ? value : {};
    const id = asNonEmptyTrimmedString(row[idName]);
    const key = asNonEmptyTrimmedString(row.id);
    if (!id || !key || typeof row.is_enabled !== 'boolean') {
      throw new CalendarError('malformed');
    }
    // An ID is not a name to show.
    const name = asNonEmptyTrimmedString(row[nameName]) ?? '';
    return { source: { id, key, name, enabled: row.is_enabled }, row };
  });
}
