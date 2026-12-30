import { type CalendarEvent, parseCalendarEvent } from '../logic/calendar';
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
import {
  CalendarError,
  calendarPath,
  failureOf,
  goOnWhile,
  parseBody,
} from './calendar-api';
import { OfflineError, type RawResponse } from './request';

/** A Google calendar that the server accepts new events for. */
export interface GoogleCalendar {
  readonly connectionId: string;
  readonly name: string;
  readonly accountEmail: string;
}

export interface NewGoogleEvent {
  readonly requestId: string;
  readonly connectionId: string;
  readonly title: string;
  readonly description: string;
  readonly location: string;
  readonly start_at: string;
  readonly end_at: string;
}

/** Nothing was saved by this request, and the person can correct it. */
export type AddRefusal =
  | 'invalid'
  | 'calendarGone'
  | 'tooLong'
  | 'googleRefused'
  | 'idUsed'
  /** The server does not offer adding, at least not to this person. */
  | 'notOffered'
  | 'offline'
  | 'signInAgain'
  | 'forbidden'
  | 'rateLimited'
  | 'unavailable';

export type AddAnswer =
  | {
      readonly kind: 'saved';
      readonly event: CalendarEvent;
      /** The account that the server used; null when it did not say. */
      readonly accountEmail: string | null;
    }
  /** It was saved by an earlier try, and somebody has deleted it since. */
  | { readonly kind: 'deleted' }
  | { readonly kind: 'refused'; readonly reason: AddRefusal }
  /** It may or may not be saved. */
  | { readonly kind: 'unconfirmed' };

/** Every call stops with `stopped` once `signal` is aborted. */
export interface CalendarAddService {
  newId(): string;
  /** Null when the server does not offer adding to this person. */
  calendars(
    workspaceId: string,
    signal: AbortSignal
  ): Promise<readonly GoogleCalendar[] | null>;
  /**
   * Sends `body` once. The same body can be sent again: the server saves one
   * event for each `requestId`.
   */
  add(
    workspaceId: string,
    body: string,
    signal: AbortSignal
  ): Promise<AddAnswer>;
}

/** Google can take longer than the server's own answers. */
const ADD_LIMIT_MS = 30_000;

const refusals: Readonly<Record<string, AddRefusal>> = {
  '400 INVALID_REQUEST': 'invalid',
  '409 CALENDAR_UNAVAILABLE': 'calendarGone',
  '409 EVENT_TEXT_TOO_LONG': 'tooLong',
  '422 GOOGLE_REFUSED': 'googleRefused',
  '409 ID_USED': 'idUsed',
};

/** The Calendar app's route for new events in a connected Google calendar. */
export class CalendarAddApi implements CalendarAddService {
  constructor(
    private readonly options: AuthorizedOptions & {
      readonly calendarBase: string;
      readonly newId: () => string;
    }
  ) {}

  newId(): string {
    return this.options.newId().toLowerCase();
  }

  async calendars(workspaceId: string, signal: AbortSignal) {
    const goOn = goOnWhile(signal);
    let answer: RawResponse | null;
    try {
      answer = await this.send(workspaceId, { method: 'GET' }, goOn);
    } catch (error) {
      goOn();
      if (!(error instanceof OfflineError)) throw error;
      throw new CalendarError('offline');
    }
    goOn();
    if (!answer) throw new CalendarError('signInAgain');
    if (answer.status === 404) return null;
    const failure = failureOf(answer);
    // Only the server's own answer says that the access is gone. A page is from
    // something in front of it.
    if (failure === 'forbidden' && !parseBody(answer.body)) {
      throw new CalendarError('unavailable');
    }
    if (failure) throw new CalendarError(failure);
    return calendarsOf(parseBody(answer.body));
  }

  async add(
    workspaceId: string,
    body: string,
    signal: AbortSignal
  ): Promise<AddAnswer> {
    const goOn = goOnWhile(signal);
    let answer: RawResponse | null;
    try {
      answer = await this.send(
        workspaceId,
        { method: 'POST', body, limitMs: ADD_LIMIT_MS },
        goOn
      );
    } catch (error) {
      goOn();
      if (error instanceof NotSentError) return refused('offline');
      if (error instanceof OfflineError) return { kind: 'unconfirmed' };
      throw error;
    }
    goOn();
    return answer ? addAnswerOf(answer) : refused('signInAgain');
  }

  private send(
    workspaceId: string,
    init: Parameters<typeof authorized>[2],
    goOn: () => void
  ): Promise<RawResponse | null> {
    goOn();
    const path = `${calendarPath(workspaceId)}/google-events`;
    return authorized(
      this.options,
      joinUrl(this.options.calendarBase, path),
      init,
      goOn
    );
  }
}

const refused = (reason: AddRefusal): AddAnswer => ({
  kind: 'refused',
  reason,
});

function calendarsOf(body: JsonRecord | null): GoogleCalendar[] {
  if (!Array.isArray(body?.calendars)) throw new CalendarError('malformed');
  return body.calendars.map((value: unknown) => {
    const row = isRecord(value) ? value : {};
    const connectionId = asNonEmptyTrimmedString(row.connectionId);
    const accountEmail = asNonEmptyTrimmedString(row.accountEmail);
    // Nobody may save without knowing which account the event goes to.
    if (!connectionId || !accountEmail) throw new CalendarError('malformed');
    return {
      connectionId,
      accountEmail,
      name: asNonEmptyTrimmedString(row.name) ?? accountEmail,
    };
  });
}

/** Whatever is not known for certain is unconfirmed. */
function addAnswerOf(answer: RawResponse): AddAnswer {
  const json = parseBody(answer.body);
  const body = json ?? {};
  if (answer.status === 200) {
    const event = savedEventOf(body.event);
    return event
      ? {
          kind: 'saved',
          event,
          accountEmail: asNonEmptyTrimmedString(body.accountEmail),
        }
      : { kind: 'unconfirmed' };
  }
  const known = `${answer.status} ${String(body.code)}`;
  if (known === '409 EVENT_DELETED') return { kind: 'deleted' };
  const reason = refusals[known];
  if (reason) return refused(reason);
  if (answer.status === 404) return refused('notOffered');
  if (answer.status === 413) return refused('tooLong');
  if ([401, 403, 429].includes(answer.status)) {
    const failure = failureOf(answer);
    switch (failure) {
      case 'forbidden':
        // A page is not the server's own answer.
        return json ? refused(failure) : { kind: 'unconfirmed' };
      case 'signInAgain':
      case 'rateLimited':
        return refused(failure);
      default:
        // A protection in front of the server stopped the request.
        return refused('unavailable');
    }
  }
  return { kind: 'unconfirmed' };
}

function savedEventOf(row: unknown): CalendarEvent | null {
  try {
    const event = parseCalendarEvent(row);
    return event.startAt && event.provider === 'google' ? event : null;
  } catch {
    return null;
  }
}
