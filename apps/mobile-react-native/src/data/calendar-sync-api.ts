import { isRecord } from '../logic/shared/json';
import { authorized, type AuthorizedOptions, joinUrl } from './authorized';
import {
  CalendarError,
  calendarPath,
  failureOf,
  goOnWhile,
  parseBody,
} from './calendar-api';
import { OfflineError, type RawResponse } from './request';

/**
 * `copied` means that the server is finished, also when some calendars failed.
 * `running` and `recent` mean that somebody else asked at the same time or
 * shortly before.
 */
export type SyncAnswer = 'copied' | 'running' | 'recent';

/** Every call stops with `stopped` once `signal` is aborted. */
export interface CalendarSyncService {
  /** How long to wait between two copies; null while the server wants none. */
  interval(workspaceId: string, signal: AbortSignal): Promise<number | null>;
  /**
   * Asks the server once to copy events from connected calendars. Nothing is
   * sent to those calendars.
   */
  copy(workspaceId: string, signal: AbortSignal): Promise<SyncAnswer>;
}

/** The server reads every connected calendar before it answers. */
const COPY_LIMIT_MS = 60_000;
const SHORTEST_SECONDS = 300;

export class CalendarSyncApi implements CalendarSyncService {
  constructor(
    private readonly options: AuthorizedOptions & {
      readonly calendarBase: string;
    }
  ) {}

  async interval(workspaceId: string, signal: AbortSignal) {
    const answer = await this.send(
      `${calendarPath(workspaceId)}/features`,
      { method: 'GET' },
      signal
    );
    if (answer.status === 404) return null;
    const failure = failureOf(answer);
    if (failure) throw new CalendarError(failure);
    const phoneSync = parseBody(answer.body)?.phoneSync;
    if (!isRecord(phoneSync) || phoneSync.enabled !== true) return null;
    const seconds = Number(phoneSync.minIntervalSeconds);
    return 1000 * Math.max(SHORTEST_SECONDS, seconds || 0);
  }

  async copy(workspaceId: string, signal: AbortSignal): Promise<SyncAnswer> {
    const answer = await this.send(
      `${calendarPath(workspaceId)}/sync`,
      {
        method: 'POST',
        body: JSON.stringify({ direction: 'inbound' }),
        limitMs: COPY_LIMIT_MS,
      },
      signal
    );
    const body = parseBody(answer.body);
    if (answer.status === 429 && body?.code === 'sync_cooldown_active') {
      return 'recent';
    }
    const failure = failureOf(answer);
    if (failure) throw new CalendarError(failure);
    if (answer.status === 202) return 'running';
    if (typeof body?.ok !== 'boolean') throw new CalendarError('malformed');
    return 'copied';
  }

  private async send(
    path: string,
    init: Parameters<typeof authorized>[2],
    signal: AbortSignal
  ): Promise<RawResponse> {
    const goOn = goOnWhile(signal);
    goOn();
    let answer: RawResponse | null;
    try {
      answer = await authorized(
        this.options,
        joinUrl(this.options.calendarBase, path),
        init,
        goOn
      );
    } catch (error) {
      goOn();
      if (!(error instanceof OfflineError)) throw error;
      throw new CalendarError('offline');
    }
    goOn();
    if (!answer) throw new CalendarError('signInAgain');
    return answer;
  }
}
