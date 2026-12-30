import {
  CalendarApi,
  type CalendarFailure,
  type CalendarPreference,
  type CalendarReads,
} from '../data/calendar-api';
import type { WorkspaceAccess } from '../data/workspace-access';
import {
  type CalendarEvent,
  type CalendarSeriesOccurrence,
  type CalendarSources,
  type FirstDayOfWeek,
  resolveFirstDayOfWeek,
} from '../logic/calendar';
import { CalendarDetail } from './calendar-detail';
import {
  type CalendarPages,
  changeItem,
  type MonthRange,
} from './calendar-pages';
import { calendarFailureOf, CalendarPart } from './calendar-part';
import { Store } from './store';

export interface CalendarState {
  readonly events: CalendarPages<CalendarEvent>;
  readonly series: CalendarPages<CalendarSeriesOccurrence>;
  /** Null until they were read once. */
  readonly sources: CalendarSources | null;
  readonly sourcesFailed: boolean;
  /**
   * When the server last copied the connected calendars. Null when that is not
   * known, undefined before the first answer.
   */
  readonly lastSync: Date | null | undefined;
  /** Null until it is known whether the person chose a zone. */
  readonly timeZone: string | null;
  readonly firstDay: FirstDayOfWeek;
}

export interface CalendarDevice {
  readonly timeZone: string;
  readonly locale: string;
}

/** Shown months are read again after this long. */
const FRESH_MS = 5 * 60_000;

/** One workspace's calendar for one account, until `signal` is aborted. */
export class CalendarController extends Store<CalendarState> {
  private readonly events: CalendarPart<CalendarEvent>;
  private readonly series: CalendarPart<CalendarSeriesOccurrence>;
  private readonly sources: CalendarDetail<CalendarSources>;
  private readonly lastSync: CalendarDetail<Date | null>;
  private preferences: 'needed' | 'loading' | 'done' = 'needed';

  constructor(
    readonly workspaceId: string,
    private readonly api: CalendarReads,
    private readonly device: CalendarDevice,
    private readonly signal: AbortSignal,
    private readonly onSessionEnded: () => void,
    private readonly now: () => number = Date.now
  ) {
    super({
      events: new Map(),
      series: new Map(),
      sources: null,
      sourcesFailed: false,
      lastSync: undefined,
      timeZone: null,
      firstDay: resolveFirstDayOfWeek('auto', 'auto', device.locale),
    });
    const failed = (failure: CalendarFailure) => this.failed(failure);
    const shared = {
      changed: () =>
        this.patch({ events: this.events.pages, series: this.series.pages }),
      failed,
      now,
    };
    this.events = new CalendarPart({
      ...shared,
      read: (range) => api.events(workspaceId, range, signal),
      eventOf: (event) => event,
    });
    this.series = new CalendarPart({
      ...shared,
      read: (range) => api.occurrences(workspaceId, range, signal),
      eventOf: ({ event }) => event,
    });
    this.sources = new CalendarDetail({
      read: () => api.sources(workspaceId, signal),
      // The switches read before still count.
      changed: (sources) =>
        this.patch(
          sources ? { sources, sourcesFailed: false } : { sourcesFailed: true }
        ),
      failed,
      now,
    });
    this.lastSync = new CalendarDetail({
      read: () => api.lastSync(workspaceId, signal),
      changed: (lastSync) => this.patch({ lastSync }),
      failed,
      now,
    });
  }

  /** Reads the months that are missing or old; with `force`, all of them. */
  readonly show = async (months: MonthRange, force = false): Promise<void> => {
    if (this.signal.aborted) return;
    const staleBefore = this.now() - FRESH_MS;
    await Promise.all([
      this.loadPreferences(force),
      this.sources.show(staleBefore, force),
      this.lastSync.show(staleBefore, force),
      this.events.show(months, staleBefore, force),
      this.series.show(months, staleBefore, force),
    ]);
  };

  /**
   * Reads an opened event again. False means that the server no longer has it;
   * any other failure leaves the event as it is.
   */
  readonly check = async (event: CalendarEvent): Promise<boolean> => {
    // An invitation belongs to another workspace, and a date of a series has
    // no row of its own. Neither can be read by its ID here.
    if (event.wsId !== this.workspaceId || this.isOccurrence(event.id)) {
      return true;
    }
    try {
      const current = await this.api.event(
        this.workspaceId,
        event.id,
        this.signal
      );
      this.replace(event.id, current);
      return true;
    } catch (error) {
      const failure = calendarFailureOf(error);
      this.failed(failure);
      if (failure !== 'gone') return true;
      this.replace(event.id, null);
      return false;
    }
  };

  private isOccurrence(id: string): boolean {
    return [...this.series.pages.values()].some(({ items }) =>
      items.some(({ event }) => event.id === id)
    );
  }

  private replace(id: string, event: CalendarEvent | null): void {
    this.events.set(changeItem(this.events.pages, id, (row) => row.id, event));
  }

  private failed(failure: CalendarFailure): void {
    if (failure === 'signInAgain' && !this.signal.aborted) {
      this.onSessionEnded();
    }
  }

  /** Without an answer the phone's own zone and week start are used. */
  private async loadPreferences(again: boolean): Promise<void> {
    if (this.preferences !== 'needed') return;
    if (this.getSnapshot().timeZone && !again) return;
    this.preferences = 'loading';
    let complete = true;
    const read = async (
      workspaceId: string | null
    ): Promise<CalendarPreference> => {
      try {
        return await this.api.preference(workspaceId, this.signal);
      } catch {
        complete = false;
        return { timeZone: null, firstDay: 'auto' };
      }
    };
    const [own, workspace] = await Promise.all([
      read(null),
      read(this.workspaceId),
    ]);
    // A choice that could not be read is asked for again when the person refreshes.
    this.preferences = complete ? 'done' : 'needed';
    const { timeZone, firstDay } = this.getSnapshot();
    if (!complete && timeZone) return;
    this.patch({
      timeZone:
        [own.timeZone, workspace.timeZone].find(isTimeZone) ??
        this.device.timeZone,
      firstDay: complete
        ? resolveFirstDayOfWeek(
            own.firstDay,
            workspace.firstDay,
            this.device.locale
          )
        : firstDay,
    });
  }

  private patch(change: Partial<CalendarState>): void {
    if (!this.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}

function isTimeZone(value: string | null): value is string {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const opened = new WeakMap<WorkspaceAccess, CalendarController>();

/**
 * The calendar behind one access, which stands for one account in one
 * workspace. What was read stays while that access is in use, also when
 * another feature is on screen, and is never found through another one.
 */
export function calendarOf(
  access: WorkspaceAccess,
  workspaceId: string
): CalendarController {
  const known = opened.get(access);
  if (known?.workspaceId === workspaceId) return known;
  const { timeZone, locale } = new Intl.DateTimeFormat().resolvedOptions();
  const controller = new CalendarController(
    workspaceId,
    new CalendarApi(access),
    { timeZone, locale },
    access.signal,
    access.sessionEnded
  );
  opened.set(access, controller);
  return controller;
}
