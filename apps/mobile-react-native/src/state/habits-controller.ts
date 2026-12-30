import type { HabitsService } from '../data/habits-api';
import {
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  currentHabitPeriod,
  habitCardTotal,
  type HabitClock,
  habitDetailTotal,
  type HabitDetailResponse,
  type HabitEntry,
  type HabitListResponse,
  type HabitCardSummary,
  habitToday,
  habitTotalWithout,
  type HabitTracker,
} from '../logic/habits';
import {
  HabitEntryController,
  type HabitEntryFailure,
  type HabitEntryOutcome,
} from './habit-entry-controller';
import { HabitFormController } from './habit-form-controller';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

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
  readonly userId: string;
  readonly open: OpenHabit | null;
  /** The open form for one entry. */
  readonly form: HabitEntryController | null;
  /** The open form for one habit. */
  readonly habitForm: HabitFormController | null;
  /** A change made without a form that did not go through. */
  readonly problem: HabitEntryFailure | null;
}

/** How many habits are read at once when the list alone is not enough. */
const DETAILS_AT_ONCE = 4;

/** One person's habits in one workspace. */
export class HabitsController extends Store<HabitsState> {
  private life = new AbortController();
  private listRun = new AbortController();
  private openRun = new AbortController();
  /** One-tap entries whose answer is still missing, by habit. */
  private readonly checks = new Map<string, HabitEntryController>();

  constructor(
    private readonly workspaceId: string,
    private readonly api: HabitsService,
    private readonly clock: () => HabitClock,
    private readonly newId: () => string,
    private readonly onSessionEnded: () => void
  ) {
    super({
      load: 'loading',
      failure: null,
      habits: null,
      today: habitToday(clock()),
      userId: '',
      open: null,
      form: null,
      habitForm: null,
      problem: null,
    });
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
    this.getSnapshot().form?.dispose();
    this.getSnapshot().habitForm?.dispose();
    for (const check of this.checks.values()) check.dispose();
    this.checks.clear();
  };

  /** Reads what is on screen again. */
  readonly refresh = async (): Promise<void> => {
    this.turnDay();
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

  /** Logs something new, or changes `entryId`. */
  readonly openForm = (
    habitId: string,
    entryId: string | null = null
  ): void => {
    this.getSnapshot().form?.dispose();
    const form = this.entryController(habitId, entryId);
    this.patch({ form, problem: null });
    void this.watch(form.load().then(() => form.getSnapshot().failure));
  };

  /** Also after an unconfirmed save: the list then shows what became of it. */
  readonly closeForm = (): void => {
    const { form } = this.getSnapshot();
    if (!form) return;
    form.dispose();
    this.patch({ form: null });
    void this.refresh();
  };

  /** Creates a habit, or changes `habitId`. */
  readonly openHabitForm = (habitId: string | null): void => {
    this.getSnapshot().habitForm?.dispose();
    const habitForm = new HabitFormController({
      workspaceId: this.workspaceId,
      habitId,
      api: this.api,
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
    const known = habits?.some(({ card }) => card.tracker.id === tracker.id);
    const created: HabitRow = {
      card: { tracker, currentMember: null, team: null, leaderboard: [] },
      total: 0,
    };
    this.patch({
      habits: known
        ? (habits?.map((row) =>
            row.card.tracker.id === tracker.id
              ? { ...row, card: { ...row.card, tracker } }
              : row
          ) ?? null)
        : habits && [...habits, created],
    });
    if (open?.detail) {
      this.patchOpen(tracker.id, { detail: { ...open.detail, tracker } });
    }
  };

  /** Null once the server confirmed it. */
  readonly archiveHabit = async (
    habitId: string
  ): Promise<RequestFailure | null> => {
    const { signal } = this.life;
    try {
      await this.api.archiveHabit(this.workspaceId, habitId, signal);
    } catch (error) {
      const failure = requestFailureOf(error, signal);
      // Gone means archived, by a repeated request or by someone else.
      if (failure !== 'gone') {
        if (failure === 'signInAgain') this.onSessionEnded();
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

  readonly dismissProblem = (): void => this.patch({ problem: null });

  /** Logs a habit that is simply done, with one tap. */
  readonly checkOff = async (habitId: string): Promise<void> => {
    const entryDate = habitToday(this.clock());
    const running = this.checks.get(habitId);
    // Only a lost answer from the same day is asked about again.
    const again = running?.unconfirmed?.entryDate === entryDate;
    if (running && !running.unconfirmed) return;
    const check =
      running && again ? running : this.entryController(habitId, null);
    this.checks.set(habitId, check);
    this.patch({ problem: null });
    const outcome = await this.sendCheck(check, entryDate);
    if (!check.unconfirmed) this.checks.delete(habitId);
    if (outcome === 'stopped') return;
    if (outcome === 'open') return this.openForm(habitId);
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
    if (outcome !== 'saved' && failure !== 'gone') return outcome;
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

  private entryController(habitId: string, entryId: string | null) {
    return new HabitEntryController({
      workspaceId: this.workspaceId,
      habitId,
      entryId,
      userId: this.getSnapshot().userId,
      api: this.api,
      clock: this.clock,
      newId: this.newId,
      onSaved: (entry, total) => this.showSaved(habitId, entry, total),
      onRemoved: ({ id }, total) => this.showRemoved(habitId, id, total),
    });
  }

  /** What the server confirmed counts, even if reading it again fails. */
  private showSaved(habitId: string, entry: HabitEntry, total: number): void {
    this.showTotal(habitId, total);
    this.patchEntries(habitId, (entries) =>
      entries.some(({ id }) => id === entry.id)
        ? entries.map((item) => (item.id === entry.id ? entry : item))
        : [entry, ...entries]
    );
  }

  private showRemoved(habitId: string, entryId: string, total: number): void {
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
      const list = await this.api.list(this.workspaceId, run.signal);
      const clock = this.clock();
      const habits = await this.withTotals(list, clock, run.signal);
      if (run.signal.aborted) return;
      this.patch({
        load: 'ready',
        failure: null,
        habits,
        today: habitToday(clock),
        userId: list.viewerUserId,
      });
    } catch (error) {
      const failure = requestFailureOf(error, run.signal);
      run.abort();
      if (failure === 'stopped') return;
      this.patch({
        load: 'failed',
        failure,
        // Nothing the server no longer shows to this person stays on screen.
        ...((failure === 'forbidden' || failure === 'notEnabled') && {
          habits: null,
          open: null,
        }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  private async withTotals(
    { trackers, viewerUserId }: HabitListResponse,
    clock: HabitClock,
    signal: AbortSignal
  ): Promise<HabitRow[]> {
    const totals = trackers.map((card) => habitCardTotal(card, clock));
    const unknown = totals.flatMap((total, index) =>
      total === null ? [index] : []
    );
    const next = async (): Promise<void> => {
      for (
        let index = unknown.shift();
        index !== undefined;
        index = unknown.shift()
      ) {
        const card = trackers[index];
        if (!card) continue;
        const detail = await this.api.detail(
          this.workspaceId,
          card.tracker.id,
          signal
        );
        totals[index] = habitDetailTotal(detail, viewerUserId, clock);
      }
    };
    await Promise.all(Array.from({ length: DETAILS_AT_ONCE }, next));
    return trackers.map((card, index) => ({ card, total: totals[index] ?? 0 }));
  }

  private async readOpen(id: string): Promise<void> {
    if (this.life.signal.aborted) return;
    this.openRun.abort();
    const run = (this.openRun = new AbortController());
    this.patchOpen(id, { load: 'loading' });
    try {
      const detail = await this.api.detail(this.workspaceId, id, run.signal);
      const { userId } = this.getSnapshot();
      this.patchOpen(id, {
        load: 'ready',
        failure: null,
        detail,
        total: habitDetailTotal(detail, userId, this.clock()),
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

  /** Yesterday's totals are not today's, even while the phone is offline. */
  private turnDay(): void {
    const { today, habits, open } = this.getSnapshot();
    const clock = this.clock();
    const now = habitToday(clock);
    if (now === today) return;
    if (now < today) {
      // Back in an earlier time zone, nothing here says what that day had.
      this.patch({
        today: now,
        load: 'loading',
        habits: null,
        open: open && { ...open, load: 'loading', detail: null, total: 0 },
      });
      return;
    }
    const ended = ({ targetPeriod }: HabitTracker) => {
      const { periodStart, periodEnd } = currentHabitPeriod(
        targetPeriod,
        clock
      );
      return today < periodStart || today > periodEnd;
    };
    this.patch({
      today: now,
      habits:
        habits?.map((row) =>
          ended(row.card.tracker) ? { ...row, total: 0 } : row
        ) ?? null,
      open:
        open?.detail && ended(open.detail.tracker)
          ? { ...open, total: 0 }
          : open,
    });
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
