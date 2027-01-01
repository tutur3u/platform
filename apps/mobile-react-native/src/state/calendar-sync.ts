import {
  CalendarSyncApi,
  type CalendarSyncService,
} from '../data/calendar-sync-api';
import type { WorkspaceAccess } from '../data/workspace-access';
import { calendarOf } from './calendar-controller';
import { calendarFailureOf } from './calendar-part';

const SHORTEST_MS = 5 * 60_000;
/** How long a copy that somebody else asked for gets before events are read. */
const LATER_MS = 10_000;

/**
 * Asks the server for new copies of connected calendars, for one account in one
 * workspace until `signal` is aborted. The server decides whether and how often
 * it wants to be asked. After a problem only the person asks again.
 */
export class CalendarSync {
  private askedAt: number | null = null;
  private intervalMs = SHORTEST_MS;
  private stopped = false;

  constructor(
    readonly workspaceId: string,
    private readonly api: CalendarSyncService,
    private readonly signal: AbortSignal,
    private readonly on: {
      /** Whether a connected calendar is on. */
      readonly connected: () => boolean;
      readonly sessionEnded: () => void;
    },
    private readonly now: () => number = Date.now
  ) {}

  /** `byPerson` is a pull to refresh. `reload` reads the events again. */
  async ask(byPerson: boolean, reload: () => Promise<unknown>): Promise<void> {
    if (this.signal.aborted || !this.on.connected()) return;
    if (this.stopped && !byPerson) return;
    const { askedAt } = this;
    if (askedAt !== null && this.now() - askedAt < this.intervalMs) return;
    this.askedAt = this.now();
    this.stopped = false;
    try {
      const interval = await this.api.interval(this.workspaceId, this.signal);
      if (interval === null) return;
      this.intervalMs = interval;
      const answer = await this.api.copy(this.workspaceId, this.signal);
      if (answer === 'running') await wait(LATER_MS);
    } catch (error) {
      const failure = calendarFailureOf(error);
      if (this.signal.aborted) return;
      // Nobody knows whether the server made copies. Their time will tell.
      this.stopped = true;
      if (failure === 'signInAgain') {
        this.on.sessionEnded();
        return;
      }
    }
    if (!this.signal.aborted) await reload();
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const opened = new WeakMap<WorkspaceAccess, CalendarSync>();

/** Asking for copies behind one access, like `calendarOf`. */
export function calendarSyncOf(
  access: WorkspaceAccess,
  workspaceId: string
): CalendarSync {
  const known = opened.get(access);
  if (known?.workspaceId === workspaceId) return known;
  const calendar = calendarOf(access, workspaceId);
  const sync = new CalendarSync(
    workspaceId,
    new CalendarSyncApi(access),
    access.signal,
    {
      connected: () =>
        calendar
          .getSnapshot()
          .sources?.connections.some(({ enabled }) => enabled) ?? false,
      sessionEnded: access.sessionEnded,
    }
  );
  opened.set(access, sync);
  return sync;
}
