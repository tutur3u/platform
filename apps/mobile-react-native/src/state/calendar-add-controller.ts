import {
  type AddAnswer,
  type AddRefusal,
  CalendarAddApi,
  type CalendarAddService,
  type GoogleCalendar,
} from '../data/calendar-add-api';
import type { CalendarFailure } from '../data/calendar-api';
import {
  eventOf,
  isTooOld,
  type KeptAdd,
  type SentAdd,
} from '../data/kept-adds';
import type { WorkspaceAccess } from '../data/workspace-access';
import {
  type CalendarDay,
  type WallDateTime,
  wallDateTimeInZone,
} from '../logic/calendar';
import { calendarOf } from './calendar-controller';
import { CalendarDetail } from './calendar-detail';
import { type EventDraft, newDraft, requestOf } from './calendar-draft';
import { monthOf } from './calendar-pages';
import { calendarFailureOf } from './calendar-part';
import { Store } from './store';

/** `notKept` means that nothing was sent, as the phone could not store it. */
export type AddProblem = AddRefusal | 'notKept';

export interface AddForm {
  readonly draft: EventDraft;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly problem: AddProblem | null;
  /** While there is one, the draft shows what was sent and cannot change. */
  readonly unconfirmed: SentAdd | null;
  /**
   * The phone still has the unconfirmed event that this one was made of. It is
   * never sent from here, and the stored copy of this one takes its place.
   */
  readonly replacing: boolean;
}

export type AddNotice =
  | { readonly kind: 'added'; readonly accountEmail: string }
  | { readonly kind: 'deleted' }
  /** An unconfirmed event was given up. Its text is deleted. */
  | { readonly kind: 'maybeMissing' };

export interface CalendarAddState {
  /** Whether it is known what the phone kept. No event can be added before. */
  readonly restored: boolean;
  /** Null until they were read, and when the server does not offer adding. */
  readonly calendars: readonly GoogleCalendar[] | null;
  /** The server answered that it does not offer adding to this person. */
  readonly notOffered: boolean;
  readonly calendarsFailure: CalendarFailure | null;
  readonly form: AddForm | null;
  /** An unconfirmed event stays when its form is closed. */
  readonly open: boolean;
  readonly notice: AddNotice | null;
}

/** The list of calendars is read again after this long. */
const FRESH_MS = 5 * 60_000;

/**
 * Adds events to a connected Google calendar, for one account in one workspace
 * until `signal` is aborted. A request is kept on the phone before it is sent,
 * and only ever sent when the person asks for it, also after a restart. Once
 * one was unclear, a later refusal proves nothing about it.
 */
export class CalendarAddController extends Store<CalendarAddState> {
  private readonly calendars: CalendarDetail<readonly GoogleCalendar[] | null>;

  constructor(
    readonly workspaceId: string,
    private readonly api: CalendarAddService,
    private readonly kept: KeptAdd,
    private readonly signal: AbortSignal,
    private readonly on: {
      readonly added: (start: CalendarDay, end: CalendarDay) => void;
      readonly sessionEnded: () => void;
    },
    private readonly now: () => number = Date.now
  ) {
    super({
      restored: false,
      calendars: null,
      notOffered: false,
      calendarsFailure: null,
      form: null,
      open: false,
      notice: null,
    });
    this.calendars = new CalendarDetail({
      read: () => api.calendars(workspaceId, signal),
      changed: (calendars) => this.useCalendars(calendars),
      failed: (calendarsFailure) => {
        this.patch({
          calendarsFailure,
          ...(calendarsFailure === 'forbidden' && { calendars: null }),
        });
        if (calendarsFailure === 'forbidden') this.giveUp();
        if (calendarsFailure === 'signInAgain') this.endSession();
      },
      now,
    });
  }

  /**
   * Reads which calendars can be chosen when that is old, or with `force`. A
   * server that does not offer adding is asked again only after the next start
   * or sign-in.
   */
  readonly show = async (force = false): Promise<void> => {
    if (this.signal.aborted) return;
    await this.restore();
    if (this.signal.aborted) return;
    const { form } = this.getSnapshot();
    if (form?.unconfirmed && isTooOld(form.unconfirmed, this.now())) {
      this.giveUp();
    }
    if (this.getSnapshot().notOffered) return;
    await this.calendars.show(this.now() - FRESH_MS, force);
  };

  /** Shows what an earlier start of the app left unconfirmed. Sends nothing. */
  private async restore(): Promise<void> {
    if (this.getSnapshot().restored) return;
    let kept: SentAdd | 'note' | null;
    try {
      kept = await this.kept.read();
    } catch {
      // A locked phone, for example. The next `show` tries again.
      return;
    }
    if (this.signal.aborted || this.getSnapshot().restored) return;
    if (kept === 'note') {
      this.patch({ restored: true, notice: { kind: 'maybeMissing' } });
      return;
    }
    const form = kept && formOf(kept);
    if (kept && !form) void this.kept.toNote().catch(() => {});
    this.patch({
      restored: true,
      form,
      ...(kept && !form && { notice: { kind: 'maybeMissing' } }),
    });
  }

  /**
   * Ends an unconfirmed event that is too old, or whose workspace is closed to
   * the person. A calendar that is not offered does not end it.
   */
  private giveUp(): void {
    const { form } = this.getSnapshot();
    if (this.signal.aborted || !form || form.saving) return;
    if (!form.unconfirmed && !form.replacing) return;
    void this.kept.toNote().catch(() => {});
    if (!form.unconfirmed) {
      // What is being typed was never sent.
      this.patchForm({ replacing: false });
      return;
    }
    this.patch({ form: null, open: false, notice: { kind: 'maybeMissing' } });
  }

  /** Opens the form for `day`, or the event that is not confirmed yet. */
  readonly openForm = (day: CalendarDay, timeZone: string): void => {
    const { form, calendars, restored } = this.getSnapshot();
    if (form) {
      this.patch({ open: true });
      return;
    }
    if (!calendars || !restored) return;
    const draft = newDraft(day, new Date(this.now()), timeZone);
    this.patch({
      open: true,
      notice: null,
      form: {
        draft: withOnlyCalendar(draft, calendars),
        dirty: false,
        saving: false,
        problem: null,
        unconfirmed: null,
        replacing: false,
      },
    });
    void this.show();
  };

  /** Leaves the form. Only an unconfirmed event is still there afterwards. */
  readonly closeForm = (): void => {
    const { form } = this.getSnapshot();
    if (form?.saving) return;
    this.patch({ open: false, form: form?.unconfirmed ? form : null });
  };

  readonly change = (draft: EventDraft): void => {
    const { form } = this.getSnapshot();
    if (!form || form.saving || form.unconfirmed) return;
    this.patchForm({ draft, dirty: true, problem: null });
  };

  readonly save = async (): Promise<void> => {
    const { form, calendars } = this.getSnapshot();
    if (!form || form.saving || form.unconfirmed) return;
    // Every save is a request of its own. Only `tryAgain` repeats one.
    const request = requestOf(form.draft, this.api.newId());
    const calendar = calendars?.find(
      ({ connectionId }) => connectionId === request?.connectionId
    );
    if (!request || !calendar) return;
    await this.send(
      {
        body: JSON.stringify(request),
        calendar,
        timeZone: form.draft.timeZone,
        sentAt: this.now(),
      },
      false
    );
  };

  /**
   * Sends the unconfirmed request once more, exactly as it was, and only while
   * the server offers the same calendar of the same connection.
   */
  readonly tryAgain = async (): Promise<void> => {
    const sent = this.getSnapshot().form?.unconfirmed;
    if (!sent || this.getSnapshot().form?.saving) return;
    if (isTooOld(sent, this.now())) {
      this.giveUp();
      return;
    }
    if (!isOffered(sent.calendar, this.getSnapshot().calendars)) {
      this.patchForm({ saving: true, problem: null });
      await this.calendars.show(0, true);
      this.patchForm({ saving: false });
      const { calendars, calendarsFailure } = this.getSnapshot();
      if (calendarsFailure === 'forbidden') {
        this.giveUp();
        return;
      }
      if (!isOffered(sent.calendar, calendars)) {
        this.patchForm({
          problem: calendarsFailure
            ? listProblemOf(calendarsFailure)
            : absenceOf(calendars),
        });
        return;
      }
    }
    await this.send(sent, true);
  };

  /** Makes a new event of the unconfirmed one, which may be saved as well. */
  readonly changeUnconfirmed = (): void => {
    const { form, calendars } = this.getSnapshot();
    if (!form?.unconfirmed || form.saving) return;
    this.patchForm({
      draft: withKnownCalendar(form.draft, calendars),
      dirty: true,
      problem: null,
      unconfirmed: null,
      replacing: true,
    });
  };

  readonly discard = (): void => {
    const { form } = this.getSnapshot();
    if (form?.saving) return;
    if (form?.unconfirmed || form?.replacing) this.settle();
    this.patch({ form: null, open: false });
  };

  readonly dismissNotice = (): void => {
    if (this.getSnapshot().notice?.kind === 'maybeMissing') this.settle();
    this.patch({ notice: null });
  };

  /** Nothing is left to try again, so nothing stays on the phone. */
  private settle(): void {
    if (this.signal.aborted) return;
    // At worst it is shown again, and trying again then finds the same event.
    void this.kept.remove().catch(() => {});
  }

  private async send(sent: SentAdd, again: boolean): Promise<void> {
    if (this.signal.aborted) return;
    this.patchForm({ saving: true, problem: null });
    try {
      await this.kept.write(sent, this.signal);
    } catch {
      this.patchForm({ saving: false, problem: 'notKept' });
      return;
    }
    if (this.signal.aborted) return;
    this.patchForm({ replacing: false });
    let answer: AddAnswer;
    try {
      answer = await this.api.add(this.workspaceId, sent.body, this.signal);
    } catch (error) {
      if (calendarFailureOf(error) === 'stopped') return;
      answer = { kind: 'unconfirmed' };
    }
    switch (answer.kind) {
      case 'saved':
        this.finish({
          kind: 'added',
          accountEmail: answer.accountEmail ?? sent.calendar.accountEmail,
        });
        return;
      case 'deleted':
        this.finish({ kind: 'deleted' });
        return;
      case 'unconfirmed':
        this.patchForm({ saving: false, unconfirmed: sent });
        return;
      case 'refused': {
        // The same account finds the event again once it is signed in.
        const keep = again || answer.reason === 'signInAgain';
        this.patchForm({
          saving: false,
          problem: answer.reason,
          unconfirmed: keep ? sent : null,
        });
        if (!keep) this.settle();
        if (answer.reason === 'calendarGone' || answer.reason === 'forbidden') {
          await this.show(true);
        }
        if (answer.reason === 'signInAgain') this.endSession();
      }
    }
  }

  private finish(notice: AddNotice): void {
    const { form } = this.getSnapshot();
    this.settle();
    this.patch({ form: null, open: false, notice });
    if (form && !this.signal.aborted) {
      this.on.added(form.draft.start, form.draft.end);
    }
  }

  private useCalendars(calendars: readonly GoogleCalendar[] | null): void {
    this.patch({
      calendars,
      notOffered: calendars === null,
      calendarsFailure: null,
    });
    const { form } = this.getSnapshot();
    if (form?.unconfirmed && !form.saving) {
      const offered = isOffered(form.unconfirmed.calendar, calendars);
      if (!offered) this.patchForm({ problem: absenceOf(calendars) });
      else if (
        form.problem === 'calendarGone' ||
        form.problem === 'notOffered'
      ) {
        this.patchForm({ problem: null });
      }
    }
    if (form && !form.unconfirmed && !form.saving) {
      const draft = withKnownCalendar(form.draft, calendars);
      this.patchForm({
        draft: form.dirty ? draft : withOnlyCalendar(draft, calendars),
      });
    }
  }

  private endSession(): void {
    if (!this.signal.aborted) this.on.sessionEnded();
  }

  private patchForm(change: Partial<AddForm>): void {
    const { form } = this.getSnapshot();
    if (form) this.patch({ form: { ...form, ...change } });
  }

  private patch(change: Partial<CalendarAddState>): void {
    if (!this.signal.aborted) this.set({ ...this.getSnapshot(), ...change });
  }
}

/** The form of a request that was kept, with its text as it was sent. */
function formOf(kept: SentAdd): AddForm | null {
  const event = eventOf(kept);
  if (!event) return null;
  const { timeZone } = kept;
  const { title, location, description, connectionId } = event;
  let start: WallDateTime;
  let end: WallDateTime;
  try {
    start = wallDateTimeInZone(new Date(event.start_at), timeZone);
    end = wallDateTimeInZone(new Date(event.end_at), timeZone);
  } catch {
    // This phone does not know the zone.
    return null;
  }
  return {
    draft: { title, location, description, start, end, timeZone, connectionId },
    dirty: true,
    saving: false,
    problem: null,
    unconfirmed: kept,
    replacing: false,
  };
}

/** A new connection is another one, also to the same Google account. */
const isOffered = (
  calendar: GoogleCalendar,
  calendars: readonly GoogleCalendar[] | null
) =>
  calendars?.some(
    ({ connectionId, accountEmail }) =>
      connectionId === calendar.connectionId &&
      accountEmail === calendar.accountEmail
  ) ?? false;

/** Why a calendar is not in the server's answer. */
const absenceOf = (calendars: readonly GoogleCalendar[] | null): AddProblem =>
  calendars ? 'calendarGone' : 'notOffered';

/** Why it is not known that the calendar is offered. */
export function listProblemOf(failure: CalendarFailure): AddProblem {
  switch (failure) {
    case 'forbidden':
    case 'offline':
    case 'rateLimited':
    case 'signInAgain':
      return failure;
    default:
      return 'unavailable';
  }
}

/** Drops a calendar that is not offered any more. The person chooses again. */
function withKnownCalendar(
  draft: EventDraft,
  calendars: readonly GoogleCalendar[] | null
): EventDraft {
  const known = calendars?.some(
    ({ connectionId }) => connectionId === draft.connectionId
  );
  return known ? draft : { ...draft, connectionId: null };
}

/** A new form starts with the calendar when there is only one. */
function withOnlyCalendar(
  draft: EventDraft,
  calendars: readonly GoogleCalendar[] | null
): EventDraft {
  const [first, ...others] = calendars ?? [];
  return first && others.length === 0
    ? { ...draft, connectionId: first.connectionId }
    : draft;
}

const opened = new WeakMap<WorkspaceAccess, CalendarAddController>();

/** Adding events behind one access, like `calendarOf`. */
export function calendarAddOf(
  access: WorkspaceAccess,
  workspaceId: string
): CalendarAddController {
  const known = opened.get(access);
  if (known?.workspaceId === workspaceId) return known;
  const calendar = calendarOf(access, workspaceId);
  const controller = new CalendarAddController(
    workspaceId,
    new CalendarAddApi(access),
    access.keptAdds.for(access.userId, workspaceId),
    access.signal,
    {
      added: (start, end) =>
        void calendar.show([monthOf(start), monthOf(end)], true),
      sessionEnded: access.sessionEnded,
    }
  );
  opened.set(access, controller);
  return controller;
}
