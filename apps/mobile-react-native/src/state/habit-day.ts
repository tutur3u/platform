import { type HabitsService, sameContent } from '../data/habits-api';
import type {
  KeptEntryList,
  KeptTimer,
  WaitingEntry,
} from '../data/kept-entries';
import { requestFailureOf } from '../data/workspace-requests';
import {
  aggregateHabitPeriodEntries,
  currentHabitPeriod,
  type HabitClock,
  type HabitEntry,
  type HabitEntryValue,
  type HabitTracker,
  lastEntryOn,
  timedDays,
} from '../logic/habits';
import type { HabitHistory } from './habit-history';
import type { HabitsController } from './habits-controller';
import { Store } from './store';
import { isCopyOf } from './undone-entries';
import { isOpenUndo } from './waiting-entries';

export interface HabitDayOptions {
  readonly workspaceId: string;
  readonly api: HabitsService;
  readonly clock: () => HabitClock;
  readonly newId: () => string;
  readonly kept: KeptEntryList;
  readonly habits: HabitsController;
  readonly history: HabitHistory;
}

export interface HabitDayState {
  /** The timer that runs in this workspace. */
  readonly timer: KeptTimer | null;
  /** Habits with a change under way that nothing may be added to. */
  readonly busy: ReadonlySet<string>;
}

/** What one tap does on the page of a day, today or an earlier one. */
export class HabitDay extends Store<HabitDayState> {
  private life = new AbortController();

  constructor(private readonly options: HabitDayOptions) {
    super({ timer: null, busy: new Set() });
  }

  start(): void {
    this.life = new AbortController();
    void this.readTimer();
  }

  readonly dispose = (): void => this.life.abort();

  /** Takes back what was logged last on `day`. */
  readonly undo = (tracker: HabitTracker, day: string): Promise<void> =>
    this.alone(tracker.id, async () => {
      const { api, workspaceId, habits, history } = this.options;
      const waiting = await this.waitingOn(tracker.id, day);
      if (waiting && (await habits.takeBack(waiting.key))) {
        return this.hideCopy(tracker, waiting);
      }
      const entry = lastEntryOn(history.of(tracker.id) ?? [], day);
      if (!entry) return;
      // It can be the one that is being undone already, or its twin.
      if (this.isUnclear(entry)) return void habits.refresh();
      try {
        await api.deleteEntry(workspaceId, entry, this.life.signal);
      } catch (error) {
        const failure = requestFailureOf(error, this.life.signal);
        if (failure === 'conflict') {
          // The next tap then takes back what is shown.
          habits.report('entryChanged');
          history.expire();
          return void habits.refresh();
        }
        // Gone is what was asked for.
        if (failure !== 'gone') return this.fail(failure);
      }
      const left = (history.of(tracker.id) ?? []).filter(
        ({ id }) => id !== entry.id
      );
      habits.showRemoved(tracker.id, entry.id, this.totalOf(tracker, left));
      void habits.refresh();
    });

  /** Makes `value` the only one of a day, for a habit with one a day. */
  readonly setDay = (
    tracker: HabitTracker,
    day: string,
    value: HabitEntryValue
  ): Promise<void> =>
    this.alone(tracker.id, async () => {
      const { api, workspaceId, habits, history } = this.options;
      const { primaryMetricKey: key } = tracker;
      const waiting = await this.waitingOn(tracker.id, day);
      if (waiting) {
        const { content } = waiting;
        const values = { ...content.values, [key]: value };
        // The first one stays until the phone has the other in its place.
        if (await habits.changeWaiting(waiting.key, { ...content, values })) {
          return;
        }
      }
      const entry = lastEntryOn(history.of(tracker.id) ?? [], day);
      if (!entry || habits.isUndoing(tracker.id, day)) {
        return habits.quickAdd(tracker.id, value, day);
      }
      const { entryDate, values, note, tags } = entry;
      if (values[key] === value) return;
      let saved: HabitEntry;
      try {
        saved = await api.updateEntry(
          workspaceId,
          entry,
          { entryDate, values: { ...values, [key]: value }, note, tags },
          key,
          this.life.signal
        );
      } catch (error) {
        const failure = requestFailureOf(error, this.life.signal);
        // Another device changed it. The form shows what is there now.
        if (failure === 'conflict')
          return habits.openForm(tracker.id, entry.id);
        return this.fail(failure);
      }
      const others = (history.of(tracker.id) ?? []).filter(
        ({ id }) => id !== saved.id
      );
      habits.showSaved(
        tracker.id,
        saved,
        this.totalOf(tracker, [...others, saved])
      );
      void habits.refresh();
    });

  /** Only one runs at a time, so that every minute counts once. */
  readonly startTimer = async (habitId: string): Promise<void> => {
    if (this.getSnapshot().timer) return;
    await this.keepTimer({
      habitId,
      startedAt: this.options.clock().now.toISOString(),
    });
  };

  readonly discardTimer = (): Promise<void> => this.keepTimer(null);

  /** Logs the whole minutes, each on its day. */
  readonly finishTimer = async (tracker: HabitTracker): Promise<void> => {
    const { clock, newId, kept, habits } = this.options;
    const { timer } = this.getSnapshot();
    if (timer?.habitId !== tracker.id) return;
    const { now, timeZone } = clock();
    const days = timedDays(new Date(timer.startedAt), now, timeZone);
    if (days.length === 0) return;
    // A second tap has nothing left to log.
    this.show({ timer: null });
    try {
      await kept.finishTimer(
        days.map(({ day, minutes }) => ({
          key: newId(),
          habitId: tracker.id,
          content: {
            entryDate: day,
            values: { [tracker.primaryMetricKey]: minutes },
            note: null,
            tags: [],
          },
          loggedAt: now.toISOString(),
        }))
      );
    } catch {
      this.show({ timer });
      return habits.report('notKept');
    }
    await habits.showKept();
    void habits.refresh();
  };

  private async readTimer(): Promise<void> {
    const timer = await this.options.kept.timer().catch(() => null);
    this.show({ timer });
  }

  private async keepTimer(timer: KeptTimer | null): Promise<void> {
    try {
      await this.options.kept.setTimer(timer);
      this.show({ timer });
    } catch {
      this.options.habits.report('notKept');
    }
  }

  /** The server may list an entry that the phone still waits to hear about. */
  private hideCopy(tracker: HabitTracker, undone: WaitingEntry) {
    const { habits, history } = this.options;
    const { waiting } = habits.getSnapshot();
    const entries = history.of(tracker.id) ?? [];
    const [copy, twin] = this.copiesOf(undone);
    // Without the undo on the phone, the copy is still what the person has. Of
    // two that look the same only the server knows which one goes.
    if (!copy || twin || waiting.some(({ key }) => key === undone.key)) {
      return;
    }
    const left = entries.filter((entry) => entry !== copy);
    habits.showRemoved(tracker.id, copy.id, this.totalOf(tracker, left));
    void habits.refresh();
  }

  /**
   * What the server lists that can be `undone`. Another entry can carry the
   * same moment, so what it says counts as well.
   */
  private copiesOf(undone: WaitingEntry): HabitEntry[] {
    const known = [undone.content, ...undone.sent];
    const entries = this.options.history.of(undone.habitId) ?? [];
    return entries.filter(
      (entry) =>
        isCopyOf(entry, undone) &&
        known.some((content) => sameContent(content, entry))
    );
  }

  /** Whether an undo that is under way may be about `entry` or its twin. */
  private isUnclear(entry: HabitEntry): boolean {
    return this.options.habits.getSnapshot().undoing.some((undone) => {
      if (!isOpenUndo(undone.undone, undone.stopped)) return false;
      const copies = this.copiesOf(undone);
      return copies.length > 1 && copies.some(({ id }) => id === entry.id);
    });
  }

  /** What was logged last on `day` and is still waiting on the phone. */
  private async waitingOn(
    habitId: string,
    day: string
  ): Promise<WaitingEntry | undefined> {
    const { habits } = this.options;
    await habits.settled();
    return habits
      .getSnapshot()
      .waiting.findLast(
        ({ habitId: id, content, stopped }) =>
          id === habitId && content.entryDate === day && !stopped
      );
  }

  /** What counts in the current day or week. */
  private totalOf(
    tracker: HabitTracker,
    entries: readonly HabitEntry[]
  ): number {
    const { startDate, endDate } = currentHabitPeriod(
      tracker.targetPeriod,
      this.options.clock()
    );
    return aggregateHabitPeriodEntries(tracker, entries, startDate, endDate)
      .total;
  }

  private fail(failure: ReturnType<typeof requestFailureOf>): void {
    if (failure !== 'stopped') this.options.habits.report(failure);
  }

  /** One change after the other. A tap meanwhile is not a second one. */
  private async alone(
    habitId: string,
    work: () => Promise<void>
  ): Promise<void> {
    const { busy } = this.getSnapshot();
    if (busy.has(habitId)) return;
    this.options.habits.report(null);
    this.show({ busy: new Set([...busy, habitId]) });
    try {
      await work();
    } finally {
      const left = new Set(this.getSnapshot().busy);
      left.delete(habitId);
      this.show({ busy: left });
    }
  }

  private show(change: Partial<HabitDayState>): void {
    if (!this.life.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}
