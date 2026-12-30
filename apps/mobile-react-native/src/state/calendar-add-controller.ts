import {
  type AddAnswer,
  type AddRefusal,
  CalendarAddApi,
  type CalendarAddService,
  type GoogleCalendar,
} from '../data/calendar-add-api';
import type { CalendarFailure } from '../data/calendar-api';
import type { WorkspaceAccess } from '../data/workspace-access';
import type { CalendarDay } from '../logic/calendar';
import { calendarOf } from './calendar-controller';
import { CalendarDetail } from './calendar-detail';
import { type EventDraft, newDraft, requestOf } from './calendar-draft';
import { monthOf } from './calendar-pages';
import { calendarFailureOf } from './calendar-part';
import { Store } from './store';

/** A request that left the phone without an answer that settles it. */
export interface UnconfirmedAdd {
  /** Sent again exactly as it was. */
  readonly body: string;
  readonly calendar: GoogleCalendar;
}

export interface AddForm {
  readonly draft: EventDraft;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly problem: AddRefusal | null;
  /** While there is one, the draft shows what was sent and cannot change. */
  readonly unconfirmed: UnconfirmedAdd | null;
}

export type AddNotice =
  | { readonly kind: 'added'; readonly accountEmail: string }
  | { readonly kind: 'deleted' };

export interface CalendarAddState {
  /** Null while it is not known that this server can add to Google. */
  readonly calendars: readonly GoogleCalendar[] | null;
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
 * until `signal` is aborted. A request is only ever sent when the person asks
 * for it. Once one was unclear, a later refusal proves nothing about it.
 */
export class CalendarAddController extends Store<CalendarAddState> {
  private readonly calendars: CalendarDetail<readonly GoogleCalendar[] | null>;

  constructor(
    readonly workspaceId: string,
    private readonly api: CalendarAddService,
    private readonly signal: AbortSignal,
    private readonly on: {
      readonly added: (start: CalendarDay, end: CalendarDay) => void;
      readonly sessionEnded: () => void;
    },
    private readonly now: () => number = Date.now
  ) {
    super({
      calendars: null,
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
        if (calendarsFailure === 'signInAgain') this.endSession();
      },
      now,
    });
  }

  /** Reads which calendars can be chosen when that is old, or with `force`. */
  readonly show = (force = false): Promise<void> =>
    this.signal.aborted
      ? Promise.resolve()
      : this.calendars.show(this.now() - FRESH_MS, force);

  /** Opens the form for `day`, or the event that is not confirmed yet. */
  readonly openForm = (day: CalendarDay, timeZone: string): void => {
    const { form, calendars } = this.getSnapshot();
    if (form) {
      this.patch({ open: true });
      return;
    }
    if (!calendars) return;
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
    await this.send({ body: JSON.stringify(request), calendar }, false);
  };

  /** Sends the unconfirmed request once more, exactly as it was. */
  readonly tryAgain = async (): Promise<void> => {
    const { form } = this.getSnapshot();
    if (!form?.unconfirmed || form.saving) return;
    await this.send(form.unconfirmed, true);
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
    });
  };

  readonly discard = (): void => {
    if (this.getSnapshot().form?.saving) return;
    this.patch({ form: null, open: false });
  };

  readonly dismissNotice = (): void => this.patch({ notice: null });

  private async send(sent: UnconfirmedAdd, again: boolean): Promise<void> {
    this.patchForm({ saving: true, problem: null });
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
      case 'refused':
        this.patchForm({
          saving: false,
          problem: answer.reason,
          unconfirmed: again ? sent : null,
        });
        if (answer.reason === 'calendarGone') await this.show(true);
        if (answer.reason === 'signInAgain') this.endSession();
    }
  }

  private finish(notice: AddNotice): void {
    const { form } = this.getSnapshot();
    this.patch({ form: null, open: false, notice });
    if (form && !this.signal.aborted) {
      this.on.added(form.draft.start, form.draft.end);
    }
  }

  private useCalendars(calendars: readonly GoogleCalendar[] | null): void {
    this.patch({ calendars, calendarsFailure: null });
    const { form } = this.getSnapshot();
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
