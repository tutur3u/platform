import type { HabitEntryContent, HabitsService } from '../data/habits-api';
import type { KeptEntryList, WaitingEntry } from '../data/kept-entries';
import {
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  type HabitClock,
  type HabitDetailResponse,
  type HabitEntry,
  type HabitEntryValue,
  type HabitCardSummary,
  habitToday,
  habitTotal,
  habitTotalWithout,
  type HabitTracker,
} from '../logic/habits';
import { ArchivedHabitsController } from './archived-habits-controller';
import {
  HabitEntryController,
  type HabitEntryFailure,
  type HabitEntryOutcome,
} from './habit-entry-controller';
import { HabitFormController } from './habit-form-controller';
import type { HabitHistory } from './habit-history';
import { knownHabit, rowsWith, turnedDay } from './habits-state';
import { Store } from './store';
import type { LoadState } from './tasks-controller';
import { finishUndo } from './undone-entries';
import { isOpenUndo, type SentAs, WaitingEntries } from './waiting-entries';

export interface HabitRow {
  readonly card: HabitCardSummary;
  /** Logged by the person in their current day or week. */
  readonly total: number;
}

export interface OpenHabit {
  readonly id: string;
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  readonly detail: HabitDetailResponse | null;
  readonly total: number;
}

export interface HabitsState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** Null until the list was read once. */
  readonly habits: readonly HabitRow[] | null;
  /** The person's calendar day the totals belong to. */
  readonly today: string;
  /** When the server last answered with the list. */
  readonly syncedAt: Date | null;
  readonly userId: string;
  readonly open: OpenHabit | null;
  /** The open form for one entry. */
  readonly form: HabitEntryController | null;
  /** The day a new entry in that form starts with. Null means today. */
  readonly formDay: string | null;
  /** The open form for one habit. */
  readonly habitForm: HabitFormController | null;
  /** The open list of archived habits. */
  readonly archived: ArchivedHabitsController | null;
  /** A change made without a form that did not go through. */
  readonly problem: HabitEntryFailure | null;
  /** New entries that the server has not confirmed yet, oldest first. */
  readonly waiting: readonly WaitingEntry[];
  /** Entries taken back on the phone that the server may still have. */
  readonly undoing: readonly WaitingEntry[];
}

/** One person's habits in one workspace. */
export class HabitsController extends Store<HabitsState> {
  private life = new AbortController();
  private listRun = new AbortController();
  private openRun = new AbortController();
  /** One-tap entries whose answer is still missing, by habit. */
  private readonly checks = new Map<string, HabitEntryController>();
  private readonly outbox: WaitingEntries | undefined;

  constructor(
    private readonly workspaceId: string,
    private readonly api: HabitsService,
    private readonly clock: () => HabitClock,
    private readonly newId: () => string,
    private readonly onSessionEnded: () => void,
    private readonly kept?: KeptEntryList,
    /** Read along with the list, for a screen that shows other days. */
    private readonly history?: HabitHistory
  ) {
    super({
      load: 'loading',
      failure: null,
      habits: null,
      today: habitToday(clock()),
      syncedAt: null,
      // Kept entries can be sent before the first list arrives.
      userId: kept?.userId ?? '',
      open: null,
      form: null,
      formDay: null,
      habitForm: null,
      archived: null,
      problem: null,
      waiting: [],
      undoing: [],
    });
    this.outbox =
      kept &&
      new WaitingEntries(kept, this.sendKept, (entries) =>
        this.patch({
          waiting: entries.filter(({ undone }) => !undone),
          undoing: entries.filter(({ undone }) => undone),
        })
      );
  }

  /** Before the first `refresh`. */
  start(): void {
    this.life = new AbortController();
  }

  /** Stops every request; an answer that is still on its way is dropped. */
  readonly dispose = (): void => {
    this.life.abort();
    this.listRun.abort();
    this.openRun.abort();
    this.history?.dispose();
    this.getSnapshot().form?.dispose();
    this.getSnapshot().habitForm?.dispose();
    this.getSnapshot().archived?.dispose();
    for (const check of this.checks.values()) check.dispose();
    this.checks.clear();
  };

  /** Reads what is on screen again. */
  readonly refresh = async (): Promise<void> => {
    this.turnDay();
    await this.sendWaiting();
    const { open } = this.getSnapshot();
    await Promise.all([this.readList(), open && this.readOpen(open.id)]);
  };

  readonly openHabit = (id: string): void => {
    this.patch({
      open: { id, load: 'loading', failure: null, detail: null, total: 0 },
    });
    void this.readOpen(id);
  };

  readonly closeHabit = (): void => {
    this.openRun.abort();
    this.patch({ open: null });
  };

  /** Logs `value` with one tap. It counts at once, and is sent after that. */
  readonly quickAdd = async (
    habitId: string,
    value: HabitEntryValue,
    day: string = habitToday(this.clock())
  ): Promise<void> => {
    const row = this.rowOf(habitId);
    if (!row || !this.kept) return;
    this.patch({ problem: null });
    try {
      await this.kept.add({
        key: this.newId(),
        habitId,
        content: {
          entryDate: day,
          values: { [row.card.tracker.primaryMetricKey]: value },
          note: null,
          tags: [],
        },
        loggedAt: this.clock().now.toISOString(),
      });
    } catch {
      return this.patch({ problem: 'notKept' });
    }
    await this.showKept();
    void this.refresh();
  };

  /** After something was put into what the phone keeps. */
  readonly showKept = async (): Promise<void> => {
    await this.outbox?.show();
  };

  /** Resolves once nothing is being sent. What is left is still waiting. */
  readonly settled = async (): Promise<void> => {
    await this.outbox?.idle();
  };

  /** Shows what a stopped entry would replace; the person decides in the form. */
  readonly reviewWaiting = (key: string): void => {
    const entry = this.waitingEntry(key);
    if (!entry) return;
    this.getSnapshot().form?.dispose();
    const form = this.entryController(entry.habitId, null, entry);
    this.patch({ form, formDay: null, problem: null });
    const review = async (): Promise<HabitEntryOutcome> => {
      await form.load();
      const { failure } = form.getSnapshot();
      const outcome = failure ?? (await form.review(entry.content));
      if (this.getSnapshot().form !== form) return outcome;
      // Without anything to choose from, the form would be empty.
      if (!form.getSnapshot().conflict) {
        this.closeForm();
        if (outcome !== 'saved' && outcome !== 'stopped') {
          this.patch({ problem: outcome === 'kept' ? null : outcome });
        }
      }
      return outcome;
    };
    void this.watch(review());
  };

  /** Sends a stopped entry once more. */
  readonly retryWaiting = async (key: string): Promise<void> => {
    this.patch({ problem: null });
    try {
      await this.outbox?.sendAgain(key);
    } catch {
      return this.patch({ problem: 'notKept' });
    }
    await this.outbox?.show();
    // A round that is under way has had its turn with this entry.
    await this.outbox?.idle();
    await this.refresh();
  };

  /** Deletes an entry from the phone, once what was sent cannot arrive late. */
  readonly dropWaiting = async (key: string): Promise<void> => {
    try {
      if (!(await this.kept?.takeBack(key))) await this.kept?.remove(key);
      this.outbox?.hide(key);
    } catch {
      this.patch({ problem: 'notKept' });
    }
    await this.outbox?.show();
    void this.refresh();
  };

  /** False when it is not waiting any more, and the server has it. */
  readonly takeBack = (key: string): Promise<boolean> =>
    this.changeKept((kept) => kept.takeBack(key));

  /** As `takeBack`. Without room for it, the first content stays. */
  readonly changeWaiting = (
    key: string,
    content: HabitEntryContent
  ): Promise<boolean> => this.changeKept((kept) => kept.change(key, content));

  private async changeKept(
    change: (kept: KeptEntryList) => Promise<boolean>
  ): Promise<boolean> {
    try {
      if (!this.kept || !(await change(this.kept))) return false;
    } catch {
      this.patch({ problem: 'notKept' });
      return true;
    }
    await this.showKept();
    void this.refresh();
    return true;
  }

  /** What is logged meanwhile has to wait for it. */
  readonly isUndoing = (habitId: string, day?: string): boolean =>
    this.getSnapshot().undoing.some(
      ({ habitId: id, content, undone, stopped }) =>
        id === habitId &&
        (!day || content.entryDate === day) &&
        isOpenUndo(undone, stopped)
    );

  /** Logs something new, or changes `entryId`. */
  readonly openForm = (
    habitId: string,
    entryId: string | null = null,
    formDay: string | null = null
  ): void => {
    this.getSnapshot().form?.dispose();
    this.turnDay();
    const form = this.entryController(habitId, entryId, undefined, formDay);
    this.patch({ form, formDay, problem: null });
    const load = async () => {
      // The form must not start from an entry that is being taken back.
      if (this.isUndoing(habitId)) await this.sendWaiting();
      await form.load();
      return form.getSnapshot().failure;
    };
    void this.watch(load());
  };

  /** Also after an unconfirmed save: the list then shows what became of it. */
  readonly closeForm = (): void => {
    const { form } = this.getSnapshot();
    if (!form) return;
    form.dispose();
    this.patch({ form: null });
    void this.refresh();
  };

  readonly openArchived = (): void => {
    this.getSnapshot().archived?.dispose();
    const { workspaceId, api, clock } = this;
    this.patch({
      archived: new ArchivedHabitsController({ workspaceId, api, clock }),
      problem: null,
    });
  };

  readonly closeArchived = (): void => {
    this.getSnapshot().archived?.dispose();
    this.patch({ archived: null });
    void this.refresh();
  };

  /** Creates a habit, or changes `habitId`. */
  readonly openHabitForm = (habitId: string | null): void => {
    this.getSnapshot().habitForm?.dispose();
    const habitForm = new HabitFormController({
      workspaceId: this.workspaceId,
      habitId,
      api: this.api,
      clock: this.clock,
      newId: this.newId,
      onSaved: this.showHabit,
    });
    this.patch({ habitForm, problem: null });
    void this.watch(
      habitForm.load().then(() => habitForm.getSnapshot().failure)
    );
  };

  /** Also after an unconfirmed save: the list then shows what became of it. */
  readonly closeHabitForm = (): void => {
    const { habitForm } = this.getSnapshot();
    if (!habitForm) return;
    habitForm.dispose();
    this.patch({ habitForm: null });
    void this.refresh();
  };

  /** A habit that was created is in the list, even if reading it fails. */
  private readonly showHabit = (tracker: HabitTracker): void => {
    const { habits, open } = this.getSnapshot();
    this.patch({ habits: rowsWith(habits, tracker) });
    if (open?.detail) {
      this.patchOpen(tracker.id, { detail: { ...open.detail, tracker } });
    }
  };

  /** Null once the server confirmed it. */
  readonly archiveHabit = async (
    habitId: string
  ): Promise<RequestFailure | null> => {
    const { api, workspaceId, clock } = this;
    const { signal } = this.life;
    const habit = knownHabit(this.getSnapshot(), habitId)?.tracker;
    // Nothing shows it any more, so it is archived.
    if (!habit) return null;
    try {
      await api.archiveHabit(workspaceId, habit, habitToday(clock()), signal);
    } catch (error) {
      const failure = requestFailureOf(error, signal);
      // Gone means archived, by a repeated request or by someone else.
      if (failure !== 'gone') {
        if (failure === 'signInAgain') this.onSessionEnded();
        if (failure === 'conflict') void this.refresh();
        return failure;
      }
    }
    if (this.getSnapshot().open?.id === habitId) this.closeHabit();
    const { habits } = this.getSnapshot();
    this.patch({
      habits: habits?.filter(({ card }) => card.tracker.id !== habitId) ?? null,
    });
    void this.refresh();
    return null;
  };

  readonly report = (problem: HabitEntryFailure | null): void => {
    this.patch({ problem });
    if (problem === 'signInAgain') this.onSessionEnded();
  };

  /** Logs a habit that is simply done, with one tap. */
  readonly checkOff = async (habitId: string): Promise<void> => {
    const entryDate = habitToday(this.clock());
    if (this.isUndoing(habitId, entryDate)) return this.quickAdd(habitId, true);
    const running = this.checks.get(habitId);
    // Only a lost answer from the same day is asked about again.
    const again = running?.unconfirmed?.entryDate === entryDate;
    if (running && !running.unconfirmed) return;
    const check =
      running && again ? running : this.entryController(habitId, null);
    this.checks.set(habitId, check);
    this.patch({ problem: null });
    const outcome = await this.sendCheck(check, entryDate);
    // What the phone keeps is sent with the others, not by the next tap.
    // Without access the next tap reads the day anew.
    const denied = outcome === 'forbidden' || outcome === 'securityCheck';
    if (
      outcome === 'kept' ||
      outcome === 'signInAgain' ||
      (denied && !again) ||
      !check.unconfirmed
    ) {
      this.checks.delete(habitId);
    }
    if (outcome === 'stopped') return;
    if (outcome === 'open') return this.openForm(habitId);
    if (outcome === 'kept') {
      await this.outbox?.show();
      return;
    }
    this.patch({ problem: outcome === 'saved' ? null : outcome });
    if (outcome === 'signInAgain') return this.onSessionEnded();
    if (outcome === 'saved' || outcome === 'unconfirmed') await this.refresh();
  };

  private async sendCheck(
    check: HabitEntryController,
    entryDate: string
  ): Promise<HabitEntryOutcome | 'open'> {
    if (!check.unconfirmed) {
      await check.load();
      const { failure, entry, detail } = check.getSnapshot();
      if (!detail) return failure ?? 'stopped';
      if (entry) {
        // Today has an entry already, with things one tap could wipe out.
        return entry.values[detail.tracker.primaryMetricKey] === true
          ? 'saved'
          : 'open';
      }
    }
    const { detail } = check.getSnapshot();
    if (!detail) return 'stopped';
    const outcome = await check.save({
      entryDate,
      values: { [detail.tracker.primaryMetricKey]: true },
      note: null,
      tags: [],
    });
    return outcome === 'conflict' ? 'open' : outcome;
  }

  /** Null once the server confirmed it. */
  readonly deleteEntry = async (
    habitId: string,
    entryId: string
  ): Promise<HabitEntryFailure | null> => {
    const removal = this.entryController(habitId, entryId);
    await removal.load();
    const { failure } = removal.getSnapshot();
    const outcome = failure ?? (await removal.remove());
    removal.dispose();
    if (outcome === 'signInAgain') this.onSessionEnded();
    // Gone before it was sent: someone else deleted it, as was asked for.
    if (outcome !== 'saved' && outcome !== 'kept' && failure !== 'gone') {
      return outcome === 'conflict' ? 'entryChanged' : outcome;
    }
    if (failure === 'gone') this.dropListed(habitId, entryId);
    void this.refresh();
    return null;
  };

  /** Leads to signing in when the server no longer accepts the session. */
  readonly watch = async <T>(outcome: Promise<T>): Promise<T> => {
    const result = await outcome;
    if (result === 'signInAgain' && !this.life.signal.aborted) {
      this.onSessionEnded();
    }
    return result;
  };

  private readonly sendKept = async (entry: WaitingEntry): Promise<SentAs> => {
    const { signal } = this.life;
    if (signal.aborted) return { outcome: 'stopped' };
    if (entry.undone) return this.finishUndo(entry, signal);
    const sender = this.entryController(entry.habitId, null, entry);
    const stop = () => sender.dispose();
    signal.addEventListener('abort', stop);
    try {
      const outcome = await sender.save(entry.content);
      return { outcome, key: sender.keptKey };
    } finally {
      signal.removeEventListener('abort', stop);
      sender.dispose();
    }
  };

  private async finishUndo(
    entry: WaitingEntry,
    signal: AbortSignal
  ): Promise<SentAs> {
    const { api, workspaceId, clock, history } = this;
    const result = await finishUndo(entry, { api, workspaceId, clock, signal });
    // The day then shows what is there now.
    if (result.outcome === 'conflict') history?.expire();
    if (result.outcome !== 'saved') return result;
    // One that the phone cannot delete is asked about again, and is gone then.
    await this.kept?.remove(entry.key).catch(() => {});
    if (result.removed) history?.drop(entry.habitId, result.removed.id);
    return { outcome: 'saved' };
  }

  /** Before reading, so that the totals already include what was sent. */
  private async sendWaiting(): Promise<void> {
    const { form } = this.getSnapshot();
    const outcome = await this.outbox?.flush(
      (habitId) => this.checks.has(habitId) || !!form?.isSaving(habitId)
    );
    if (outcome === 'signInAgain' && !this.life.signal.aborted) {
      this.onSessionEnded();
    }
  }

  private waitingEntry = (key: string): WaitingEntry | undefined =>
    this.getSnapshot().waiting.find((entry) => entry.key === key);

  private rowOf = (habitId: string): HabitRow | undefined =>
    this.getSnapshot().habits?.find(({ card }) => card.tracker.id === habitId);

  private entryController(
    habitId: string,
    entryId: string | null,
    resume?: WaitingEntry,
    day: string | null = null
  ) {
    return new HabitEntryController({
      workspaceId: this.workspaceId,
      habitId,
      entryId,
      day,
      userId: this.getSnapshot().userId,
      api: this.api,
      clock: this.clock,
      newId: this.newId,
      kept: this.kept,
      resume,
      known: () => knownHabit(this.getSnapshot(), habitId),
      onSaved: (entry, total) => {
        // From here on the total has it.
        if (resume) this.outbox?.hide(resume.key);
        this.showSaved(habitId, entry, total);
      },
      onRemoved: ({ id }, total) => this.showRemoved(habitId, id, total),
    });
  }

  /** What the server confirmed counts, even if reading it again fails. */
  showSaved(habitId: string, entry: HabitEntry, total: number): void {
    this.history?.put(entry);
    this.showTotal(habitId, total);
    this.patchEntries(habitId, (entries) =>
      entries.some(({ id }) => id === entry.id)
        ? entries.map((item) => (item.id === entry.id ? entry : item))
        : [entry, ...entries]
    );
  }

  showRemoved(habitId: string, entryId: string, total: number): void {
    this.history?.drop(habitId, entryId);
    this.showTotal(habitId, total);
    this.patchEntries(habitId, (entries) =>
      entries.filter(({ id }) => id !== entryId)
    );
  }

  /** For an entry that the open habit still lists. */
  private dropListed(habitId: string, entryId: string): void {
    const { open, userId } = this.getSnapshot();
    if (open?.id !== habitId || !open.detail) return;
    const { detail, total } = open;
    this.showRemoved(
      habitId,
      entryId,
      habitTotalWithout(detail, entryId, total, userId, this.clock())
    );
  }

  private showTotal(habitId: string, total: number): void {
    // What is on its way may be older. Every change is followed by a new read.
    this.listRun.abort();
    this.openRun.abort();
    const { habits } = this.getSnapshot();
    this.patch({
      habits:
        habits?.map((row) =>
          row.card.tracker.id === habitId ? { ...row, total } : row
        ) ?? null,
    });
    this.patchOpen(habitId, { total });
  }

  private patchEntries(
    habitId: string,
    change: (entries: readonly HabitEntry[]) => readonly HabitEntry[]
  ): void {
    const { open } = this.getSnapshot();
    if (!open?.detail) return;
    const { detail } = open;
    this.patchOpen(habitId, {
      detail: { ...detail, entries: change(detail.entries) },
    });
  }

  private async readList(): Promise<void> {
    if (this.life.signal.aborted) return;
    this.listRun.abort();
    const run = (this.listRun = new AbortController());
    this.patch({ load: 'loading' });
    try {
      const clock = this.clock();
      const list = await this.api.list(
        this.workspaceId,
        habitToday(clock),
        run.signal
      );
      if (run.signal.aborted) return;
      this.patch({
        load: 'ready',
        failure: null,
        habits: list.trackers.map((card) => ({
          card,
          total: habitTotal(card),
        })),
        today: habitToday(clock),
        syncedAt: clock.now,
        userId: list.viewerUserId,
      });
      void this.history?.sync(list.trackers);
    } catch (error) {
      const failure = requestFailureOf(error, run.signal);
      run.abort();
      if (failure === 'stopped') return;
      const hidden = failure === 'forbidden' || failure === 'notEnabled';
      if (hidden) this.history?.clear();
      this.patch({
        load: 'failed',
        failure,
        // Nothing the server no longer shows to this person stays on screen.
        ...(hidden && { habits: null, open: null }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  private async readOpen(id: string): Promise<void> {
    if (this.life.signal.aborted) return;
    this.openRun.abort();
    const run = (this.openRun = new AbortController());
    this.patchOpen(id, { load: 'loading' });
    try {
      const clock = this.clock();
      const detail = await this.api.detail(
        this.workspaceId,
        id,
        habitToday(clock),
        run.signal
      );
      if (run.signal.aborted) return;
      this.patchOpen(id, {
        load: 'ready',
        failure: null,
        detail,
        total: habitTotal(detail),
      });
    } catch (error) {
      const failure = requestFailureOf(error, run.signal);
      if (failure === 'stopped') return;
      this.patchOpen(id, {
        load: 'failed',
        failure,
        ...((failure === 'forbidden' || failure === 'gone') && {
          detail: null,
        }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  private turnDay(): void {
    this.patch(turnedDay(this.getSnapshot(), this.clock()) ?? {});
  }

  private patch(change: Partial<HabitsState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }

  private patchOpen(id: string, change: Partial<OpenHabit>): void {
    const { open } = this.getSnapshot();
    if (open?.id === id) this.patch({ open: { ...open, ...change } });
  }
}
