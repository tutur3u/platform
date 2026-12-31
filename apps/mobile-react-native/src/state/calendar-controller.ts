import {
  CalendarApi,
  type CalendarCopies,
  type CalendarFailure,
  type CalendarPreference,
  type CalendarService,
} from '../data/calendar-api';
import type { WorkspaceAccess } from '../data/workspace-access';
import {
  type CalendarAccount,
  type CalendarEvent,
  type CalendarSeriesOccurrence,
  type CalendarSources,
  type CalendarSwitch,
  type FirstDayOfWeek,
  resolveFirstDayOfWeek,
  withSwitch,
} from '../logic/calendar';
import { CalendarDetail } from './calendar-detail';
import {
  type CalendarPages,
  changeItem,
  type MonthRange,
} from './calendar-pages';
import { calendarFailureOf, CalendarPart } from './calendar-part';
import { Store } from './store';

/** A switch that is being saved, or whose last change was not. */
export interface OpenSwitch extends CalendarSwitch {
  /** Null while it is being saved. */
  readonly failure: CalendarFailure | null;
}

export interface CalendarState {
  readonly events: CalendarPages<CalendarEvent>;
  readonly series: CalendarPages<CalendarSeriesOccurrence>;
  /** Null until they were read once. */
  readonly sources: CalendarSources | null;
  readonly sourcesFailed: boolean;
  /** By the key of the calendar. `sources` keeps what the server confirmed. */
  readonly switches: ReadonlyMap<string, OpenSwitch>;
  /** This person's connected accounts; null until they were read once. */
  readonly accounts: readonly CalendarAccount[] | null;
  readonly accountsFailure: CalendarFailure | null;
  /** Null when it could not be read, undefined before the first answer. */
  readonly copies: CalendarCopies | null | undefined;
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
/** The zone and the first day of the week rarely change. */
const PREFERENCES_FRESH_MS = 10 * 60_000;

/** One workspace's calendar for one account, until `signal` is aborted. */
export class CalendarController extends Store<CalendarState> {
  private readonly events: CalendarPart<CalendarEvent>;
  private readonly series: CalendarPart<CalendarSeriesOccurrence>;
  private readonly sources: CalendarDetail<CalendarSources>;
  private readonly accounts: CalendarDetail<readonly CalendarAccount[]>;
  private readonly copies: CalendarDetail<CalendarCopies>;
  private preferencesAskedAt = Number.NEGATIVE_INFINITY;
  private readingPreferences = false;
  private preferencesRun = 0;

  constructor(
    readonly workspaceId: string,
    private readonly api: CalendarService,
    private readonly device: () => CalendarDevice,
    private readonly signal: AbortSignal,
    private readonly onSessionEnded: () => void,
    private readonly now: () => number = Date.now
  ) {
    super({
      events: new Map(),
      series: new Map(),
      sources: null,
      sourcesFailed: false,
      switches: new Map(),
      accounts: null,
      accountsFailure: null,
      copies: undefined,
      timeZone: null,
      firstDay: resolveFirstDayOfWeek('auto', 'auto', device().locale),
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
      changed: (sources) =>
        this.patch({
          sources,
          sourcesFailed: false,
          switches: withoutSettled(this.getSnapshot().switches, sources),
        }),
      // The switches read before still count.
      failed: (failure) => {
        this.patch({ sourcesFailed: true });
        failed(failure);
      },
      now,
    });
    this.accounts = new CalendarDetail({
      read: () => api.accounts(workspaceId, signal),
      changed: (accounts) => this.patch({ accounts, accountsFailure: null }),
      failed: (accountsFailure) => {
        this.patch({ accountsFailure });
        failed(accountsFailure);
      },
      now,
    });
    this.copies = new CalendarDetail({
      read: () => api.copies(workspaceId, signal),
      changed: (copies) => this.patch({ copies }),
      failed: (failure) => {
        // An old time would look as if it had just been checked.
        this.patch({ copies: null });
        failed(failure);
      },
      now,
    });
  }

  /** Reads the months that are missing or old; with `force`, all of them. */
  readonly show = async (months: MonthRange, force = false): Promise<void> => {
    if (this.signal.aborted) return;
    const staleBefore = this.now() - FRESH_MS;
    await Promise.all([
      this.showPreferences(),
      this.sources.show(staleBefore, force),
      this.copies.show(staleBefore, force),
      this.events.show(months, staleBefore, force),
      this.series.show(months, staleBefore, force),
    ]);
  };

  /** Reads the settings again. A read that began before this does not count. */
  readonly reloadPreferences = (): Promise<void> => {
    this.readingPreferences = false;
    return this.showPreferences(true);
  };

  /** Reads whose accounts the connected calendars come from. */
  readonly showAccounts = (force = false): Promise<void> =>
    this.signal.aborted
      ? Promise.resolve()
      : this.accounts.show(this.now() - FRESH_MS, force);

  /**
   * Saves a switch. It is sent once: while it is being saved another tap does
   * nothing, and after a failure only the person tries again.
   */
  readonly setSwitch = async (change: CalendarSwitch): Promise<void> => {
    const known = this.getSnapshot().switches.get(change.key);
    if (this.signal.aborted || (known && !known.failure)) return;
    this.patchSwitch(change, { ...change, failure: null });
    try {
      await this.api.setSwitch(this.workspaceId, change, this.signal);
    } catch (error) {
      const failure = calendarFailureOf(error);
      this.patchSwitch(change, { ...change, failure });
      this.failed(failure);
      // Reading again shows whether an unclear change was saved after all, and
      // what this person can still switch after a refusal.
      if (['unconfirmed', 'forbidden', 'gone'].includes(failure)) {
        await this.sources.show(0, true);
      }
      return;
    }
    const { sources } = this.getSnapshot();
    if (sources) this.sources.set(withSwitch(sources, change));
    this.patchSwitch(change, null);
  };

  private patchSwitch({ key }: CalendarSwitch, open: OpenSwitch | null): void {
    const switches = new Map(this.getSnapshot().switches);
    if (open) switches.set(key, open);
    else switches.delete(key);
    this.patch({ switches });
  }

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

  /**
   * Reads the time zone and the first day of the week when they are old, or at
   * once with `force`. Without an answer those of the phone are used.
   */
  async showPreferences(force = false): Promise<void> {
    if (this.signal.aborted || this.readingPreferences) return;
    const staleBefore = this.now() - PREFERENCES_FRESH_MS;
    if (!force && this.preferencesAskedAt >= staleBefore) return;
    const run = ++this.preferencesRun;
    this.preferencesAskedAt = this.now();
    this.readingPreferences = true;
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
    if (run !== this.preferencesRun) return;
    this.readingPreferences = false;
    // A failed answer is asked for again with the next events.
    if (!complete) this.preferencesAskedAt = Number.NEGATIVE_INFINITY;
    const device = this.device();
    const { timeZone, firstDay } = this.getSnapshot();
    // What was read before still counts when it cannot be read again.
    if (!complete && timeZone) return;
    this.patch({
      timeZone:
        [own.timeZone, workspace.timeZone].find(isTimeZone) ?? device.timeZone,
      firstDay: complete
        ? resolveFirstDayOfWeek(own.firstDay, workspace.firstDay, device.locale)
        : firstDay,
    });
  }

  private patch(change: Partial<CalendarState>): void {
    if (!this.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}

/** A failed change is settled once the server has the wanted value anyway. */
function withoutSettled(
  switches: ReadonlyMap<string, OpenSwitch>,
  sources: CalendarSources
): ReadonlyMap<string, OpenSwitch> {
  return new Map(
    [...switches].filter(
      ([key, { list, enabled, failure }]) =>
        !failure ||
        sources[list].some(
          (source) => source.key === key && source.enabled !== enabled
        )
    )
  );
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
  const controller = new CalendarController(
    workspaceId,
    new CalendarApi(access),
    () => new Intl.DateTimeFormat().resolvedOptions(),
    access.signal,
    access.sessionEnded
  );
  opened.set(access, controller);
  return controller;
}

/** The person's date settings are other ones; an open calendar follows them. */
export function dateSettingsChanged(access: WorkspaceAccess): void {
  void opened.get(access)?.reloadPreferences();
}
