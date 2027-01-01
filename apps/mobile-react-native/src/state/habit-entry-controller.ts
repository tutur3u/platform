import {
  entryWasRemoved,
  keyWasUsed,
  type HabitEntryContent,
  sameContent,
} from '../data/habits-api';
import type { WaitingEntry } from '../data/kept-entries';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  type HabitDetailResponse,
  type HabitEntry,
  habitToday,
  habitTotal,
  habitTotalWith,
  habitTotalWithout,
} from '../logic/habits';
import { afterFailure, UNDECIDED, WAITS } from './habit-entry-outcomes';
import {
  isCounterpart,
  keyToSettle,
  LISTED_ENTRIES,
  mayHaveOlder,
  oneADay,
  onDay,
  type PendingEntry,
  says,
  type SentEntry,
  shownBefore,
  standsForDay,
} from './habit-entry-rules';
import type {
  HabitEntryConflict,
  HabitEntryFormOptions,
  HabitEntryFormState,
  HabitEntryOutcome,
} from './habit-entry-options';
import { Store } from './store';
import { isSameMoment } from './undone-entries';

export type {
  HabitEntryConflict,
  HabitEntryFailure,
  HabitEntryFormState,
  HabitEntryOutcome,
} from './habit-entry-options';

/**
 * Logs or changes one entry. Nothing counts as saved before the server's
 * answer. With `kept`, a new entry stays on the phone until then; a change is
 * sent again only when the person asks.
 */
export class HabitEntryController extends Store<HabitEntryFormState> {
  readonly habitId: string;
  readonly openedAt: Date;
  private readonly life = new AbortController();
  /** A new entry whose answer was lost, to be repeated under the same key. */
  private pending: PendingEntry | null = null;
  /** What the next save changes; the form keeps the entry it opened with. */
  private base: HabitEntry | null = null;
  /** The entry this form logged. */
  private loggedId: string | null = null;
  /** The last change sent, to know the person's own from someone else's. */
  private sent: HabitEntryContent | null = null;
  private waiting: HabitEntryContent | null = null;
  private saving = false;
  /** A kept entry whose key the server may have, or may still get. */
  private unsettled: WaitingEntry | null = null;
  /** What the phone keeps for this form. */
  private keptEntry: Pick<PendingEntry, 'key' | 'content'> | null = null;
  /** It waits there for a decision, and is not sent by itself. */
  private held = false;
  /** What the person is asked once the phone has kept what they entered. */
  private question: HabitEntryConflict | null = null;

  constructor(private readonly options: HabitEntryFormOptions) {
    super({
      load: 'loading',
      failure: null,
      detail: null,
      entry: null,
      total: 0,
      conflict: null,
    });
    this.habitId = options.habitId;
    this.openedAt = options.clock().now;
    const { resume } = options;
    if (resume) {
      const { key, content, loggedAt, sent } = resume;
      this.pending = { key, content, loggedAt, sent: true };
      this.keptEntry = { key, content };
      this.unsettled = sent.length > 0 ? resume : null;
    }
  }

  /** True for a kept entry, which has no typed text to return to. */
  get resumes(): boolean {
    return this.options.resume !== undefined;
  }

  get unconfirmed(): HabitEntryContent | null {
    return this.pending?.content ?? null;
  }

  readonly load = async (): Promise<void> => {
    const { entryId, clock, resume, day } = this.options;
    this.patch({ load: 'loading', failure: null });
    try {
      const detail = await this.readOrKnown();
      const logged = day ?? habitToday(clock());
      // A kept entry must not pass for a change of the one on the server.
      const entry = resume
        ? undefined
        : this.own(detail).find((item) =>
            entryId
              ? item.id === entryId
              : oneADay(detail) && onDay(item, logged)
          );
      if (entryId && !entry) throw new RequestError('gone');
      this.base = entry ?? null;
      this.patch({
        load: 'ready',
        detail,
        entry: entry ?? null,
        total: habitTotal(detail),
      });
    } catch (error) {
      this.patch({
        load: 'failed',
        failure: requestFailureOf(error, this.life.signal),
      });
    }
  };

  readonly save = (content: HabitEntryContent): Promise<HabitEntryOutcome> =>
    this.submit(content, () => this.write(content, null));

  /**
   * Shows what the server has next to `content`. It sends nothing: only the
   * answer to the question does, also when nothing is there to compare.
   */
  readonly review = (content: HabitEntryContent): Promise<HabitEntryOutcome> =>
    this.submit(content, async () => {
      const detail = await this.read();
      const loggedAt = this.options.resume?.loggedAt ?? '';
      const theirs = this.own(detail).find(
        isCounterpart(detail, { loggedAt, content })
      );
      if (theirs) this.stopFor(theirs);
      this.checkOlderDays(detail, content);
      this.ask({ kind: 'missing', theirs: null });
    });

  /** Saves over what the person was shown, and over nothing newer. */
  readonly replaceTheirs = async (): Promise<HabitEntryOutcome> => {
    const { conflict } = this.getSnapshot();
    const { waiting } = this;
    if (!waiting || !conflict) return 'stopped';
    let outcome: HabitEntryOutcome;
    try {
      outcome = await this.submit(waiting, () => this.write(waiting, conflict));
    } catch {
      // Whatever broke, nobody knows how far the change got.
      outcome = 'unconfirmed';
    }
    if (outcome === 'saved' || outcome === 'kept') {
      this.patch({ conflict: null });
    } else if (outcome !== 'conflict' && outcome !== 'stopped') {
      this.patch({ conflict: null, failure: outcome });
    }
    return outcome;
  };

  readonly keepEditing = (): void => this.patch({ conflict: null });

  readonly remove = async (): Promise<HabitEntryOutcome> => {
    const { entry, detail, total } = this.getSnapshot();
    if (!entry || !detail || this.saving) return 'stopped';
    const { api, workspaceId, userId, clock, onRemoved } = this.options;
    return this.run(async () => {
      try {
        await api.deleteEntry(workspaceId, entry, this.life.signal);
      } catch (error) {
        if (requestFailureOf(error, this.life.signal) !== 'gone') throw error;
        // A phone may repeat a delete by itself; the repeat finds nothing.
        const left = this.own(await this.read());
        if (left.some(({ id }) => id === entry.id)) throw error;
      }
      if (this.life.signal.aborted) return;
      onRemoved?.(
        entry,
        habitTotalWithout(detail, entry.id, total, userId, clock())
      );
    });
  };

  readonly dispose = (): void => this.life.abort();

  private async submit(
    content: HabitEntryContent,
    work: () => Promise<void>
  ): Promise<HabitEntryOutcome> {
    if (this.saving) return 'stopped';
    this.waiting = content;
    this.question = null;
    this.patch({ failure: null });
    const sent = await this.run(work);
    const outcome = this.options.kept ? await this.settle(content, sent) : sent;
    if (this.question) this.patch({ conflict: this.question });
    return outcome;
  }

  /** Decides what becomes of the entry on the phone. */
  private async settle(
    content: HabitEntryContent,
    outcome: HabitEntryOutcome
  ): Promise<HabitEntryOutcome> {
    if (outcome === 'saved') {
      await this.letGo();
      return outcome;
    }
    // What becomes of a kept entry is up to the one who sends it again.
    if (this.options.resume || UNDECIDED.has(outcome)) return outcome;
    if (outcome === 'conflict') {
      // Without a copy the person has to know that only the form has it.
      if (!(await this.hold(content))) this.patch({ failure: 'notKept' });
      return outcome;
    }
    const { pending, keptEntry } = this;
    // What is held stays until the person decides, whatever this attempt says.
    if (this.held) return outcome;
    if (!WAITS.has(outcome)) {
      await this.letGo();
      return outcome;
    }
    // Only what was sent first is kept, so the form stays open with the rest.
    if (pending?.sent && !sameContent(pending.content, content)) return outcome;
    if (keptEntry && sameContent(keptEntry.content, content)) return 'kept';
    // Changes of an entry that exists are not kept.
    if (this.options.entryId || this.baseFor(content)) return outcome;
    this.pending = this.toSend(content);
    return (await this.keep()) ? 'kept' : outcome;
  }

  /**
   * Keeps what the person entered while they decide, also when the app ends
   * before that. A change of an entry that adds up is not a new entry, so that
   * one stays in the form only. False when the phone could not keep it.
   */
  private async hold(content: HabitEntryContent): Promise<boolean> {
    const { kept, habitId } = this.options;
    const { pending, keptEntry } = this;
    const isNew = standsForDay(
      this.getSnapshot().detail,
      this.baseFor(content),
      content
    );
    if (!kept || !(keptEntry || pending?.sent || isNew)) return true;
    const { key, loggedAt } = (this.pending = this.toSend(content));
    const sent = pending?.sent ? [pending.content] : [];
    try {
      await kept.hold({ key, habitId, content, loggedAt }, sent);
      this.keptEntry = { key, content };
      this.held = true;
      return true;
    } catch {
      return false;
    }
  }

  /** An entry that was never sent takes the latest content. */
  private toSend(content: HabitEntryContent): PendingEntry {
    const { newId, clock } = this.options;
    const { pending } = this;
    // The kept entry and the one sent have to be the same in every part.
    if (pending && (pending.sent || sameContent(pending.content, content))) {
      return pending;
    }
    return {
      key: pending?.key ?? newId(),
      content,
      loggedAt: this.options.resume?.loggedAt ?? clock().now.toISOString(),
      sent: false,
    };
  }

  /** Before the entry leaves the phone, so that closing the app loses nothing. */
  private async keep(): Promise<boolean> {
    const { kept, habitId } = this.options;
    if (!kept || !this.pending) return false;
    const { key, content, loggedAt } = this.pending;
    const { keptEntry } = this;
    const isKept =
      keptEntry?.key === key && sameContent(keptEntry.content, content);
    // What is held is sent again by itself from here on.
    if (isKept && !this.held) return true;
    try {
      await kept.add({ key, habitId, content, loggedAt });
      this.keptEntry = { key, content };
      this.held = false;
      return true;
    } catch {
      return false;
    }
  }

  private async letGo(): Promise<void> {
    const { keptEntry } = this;
    this.keptEntry = null;
    this.held = false;
    if (!keptEntry) return;
    const { key, content } = keptEntry;
    // One that the phone cannot delete is sent again, which changes nothing.
    await this.options.kept?.confirmed(key, content).catch(() => {});
  }

  /**
   * Before a kept entry leaves the phone. Without the note, undoing it later
   * would take it for one that the server never got, so it is not sent.
   */
  private async leaves(): Promise<void> {
    const { kept } = this.options;
    if (!kept || !this.keptEntry) return;
    const may = await kept.sending(this.keptEntry.key).catch(() => null);
    if (may === null) throw new RequestError('unavailable');
    // A form may say again what a round has sent meanwhile, under the same key.
    if (!may && this.options.resume) throw new RequestError('stopped');
  }

  /** Finds out what became of an earlier request before anything is sent. */
  private async settleSent(
    key: string,
    content: HabitEntryContent,
    detail: HabitDetailResponse,
    accepted: HabitEntryConflict | null,
    theirs: HabitEntry | undefined
  ): Promise<void> {
    const { api, workspaceId, habitId } = this.options;
    const {
      entry: found,
      outcome,
      ownRevision,
    } = await api.settleEntry(workspaceId, habitId, key, this.life.signal);
    if (!found) {
      // The server did not say what became of it, so it is asked again.
      if (!outcome) throw new RequestError('unavailable');
      if (outcome === 'removed') {
        // Somebody deleted it, and only the person can bring it back.
        if (!theirs && accepted?.theirs !== null) {
          this.ask({ kind: 'missing', theirs: null });
        }
        if (theirs && !sameContent(theirs, content)) {
          this.compare(theirs, null, accepted);
        }
      }
      // That key logs nothing any more, so what the person wants needs another.
      await this.renew(key, content);
      this.unsettled = null;
      return this.write(content, accepted);
    }
    if (sameContent(found, content)) {
      this.pending = null;
      return this.confirmed(found, detail);
    }
    // The day it would move to can have an entry from elsewhere.
    const isOther = theirs !== undefined && theirs.id !== found.id;
    const target = isOther ? theirs : found;
    const revision = isOther ? null : ownRevision;
    // Without the server's word for it the person compares both.
    this.compare(target, revision === null ? null : found, accepted);
    this.loggedId = target.id;
    await this.change(target, content, detail, revision);
    this.pending = null;
  }

  /** Keeps `content` under a new key in the place of `old`, in one step. */
  private async renew(old: string, content: HabitEntryContent): Promise<void> {
    const { kept, habitId } = this.options;
    this.pending = null;
    const { key, loggedAt } = (this.pending = this.toSend(content));
    const entry = { key, habitId, content, loggedAt };
    // What the phone does not keep yet is kept before it is sent.
    if (!kept || !this.keptEntry) return;
    const done = await kept.renew(old, entry).catch(() => null);
    if (done === null) throw new RequestError('unavailable');
    if (!done) throw new RequestError('stopped');
    this.keptEntry = { key, content };
    this.held = false;
  }

  private async run(work: () => Promise<unknown>): Promise<HabitEntryOutcome> {
    this.saving = true;
    try {
      await work();
      return 'saved';
    } catch (error) {
      if (error instanceof DayTaken) return 'dayTaken';
      return requestFailureOf(error, this.life.signal);
    } finally {
      this.saving = false;
    }
  }

  private async write(
    content: HabitEntryContent,
    accepted: HabitEntryConflict | null
  ): Promise<void> {
    const entry = this.baseFor(content);
    // What the form was opened with may have changed since.
    const detail = await this.read();
    if (entry) {
      const listed = this.own(detail).find(({ id }) => id === entry.id);
      if (!listed && detail.entries.length < LISTED_ENTRIES) {
        throw new RequestError('gone');
      }
      if (listed) this.compare(listed, entry, accepted);
      const other = this.own(detail).some(
        (item) => item.id !== entry.id && onDay(item, content.entryDate)
      );
      if (oneADay(detail) && other) throw new DayTaken();
      return this.change(listed ?? entry, content, detail);
    }
    const theirs = oneADay(detail)
      ? (this.own(detail).find((item) => onDay(item, content.entryDate)) ??
        shownBefore(content, detail, accepted?.theirs))
      : undefined;
    const sentKey = keyToSettle(content, theirs, this.sentBefore());
    if (sentKey) {
      return this.settleSent(sentKey, content, detail, accepted, theirs);
    }
    if (theirs) {
      if (
        sameContent(theirs, content) ||
        (this.options.resume && says(theirs, content))
      ) {
        this.pending = null;
        return this.confirmed(theirs, detail);
      }
      this.compare(theirs, this.getSnapshot().entry, accepted);
      await this.change(theirs, content, detail);
      this.pending = null;
      return;
    }
    // What the person agreed to replace is gone, which they have not seen.
    if (accepted?.kind === 'changed') {
      this.ask({ kind: 'missing', theirs: null });
    }
    if (accepted?.kind !== 'maybe') this.checkOlderDays(detail, content);
    await this.create(content, detail, accepted);
  }

  /** What the server may have, or may still get, of this entry. */
  private sentBefore(): SentEntry | null {
    const { unsettled, pending, options } = this;
    if (unsettled) return unsettled;
    return pending?.sent && !options.resume
      ? { ...pending, sent: [pending.content] }
      : null;
  }

  /**
   * A form for logging picks up the day's entry. Under another day it logs
   * that day instead of moving the entry there. What the form logged itself
   * stays the entry it changes.
   */
  private baseFor({ entryDate }: HabitEntryContent): HabitEntry | null {
    const { base } = this;
    if (!base || this.options.entryId || base.id === this.loggedId) return base;
    return onDay(base, entryDate) ? base : null;
  }

  private async create(
    content: HabitEntryContent,
    detail: HabitDetailResponse,
    accepted: HabitEntryConflict | null
  ): Promise<void> {
    const { api, workspaceId, habitId } = this.options;
    const repeated = this.pending?.sent === true;
    const pending = (this.pending = this.toSend(content));
    const { key, loggedAt } = pending;
    // Another device can log on that day at any moment until the server has it.
    const onlyNew = oneADay(detail);
    await this.keep();
    await this.leaves();
    this.pending = { key, content, loggedAt, sent: true };
    try {
      const saved = await api.createEntry(
        workspaceId,
        habitId,
        key,
        { ...content, occurredAt: new Date(loggedAt) },
        this.life.signal,
        onlyNew
      );
      this.pending = null;
      await this.letGo();
      this.sent = content;
      this.loggedId = saved.id;
      this.confirmed(saved, detail);
    } catch (error) {
      const failure = requestFailureOf(error, this.life.signal);
      if (onlyNew && failure === 'conflict' && !entryWasRemoved(error)) {
        return this.meetOther(content, error);
      }
      if (repeated && this.pending && failure === 'conflict') {
        // The server knows the key, so logging anew could count twice.
        const { resume } = this.options;
        if (!entryWasRemoved(error)) {
          throw resume ? error : new RequestError('unconfirmed');
        }
        // It was saved and then deleted elsewhere. Only the person undoes that.
        if (accepted?.theirs !== null) {
          if (resume) return;
          this.ask({ kind: 'missing', theirs: null });
        }
        await this.renew(key, content);
        this.unsettled = null;
        return this.create(content, detail, null);
      }
      // Without a lost answer there is nothing to repeat.
      if (!repeated || pending.turnedAway) {
        const isKept = this.keptEntry?.key === key;
        this.pending = afterFailure(this.pending, pending, failure, isKept);
      }
      throw error;
    }
  }

  /** Another device logged on that day just before this phone did. */
  private async meetOther(
    content: HabitEntryContent,
    refusal: unknown
  ): Promise<void> {
    const { api, workspaceId, habitId } = this.options;
    const detail = await this.read();
    const isOnDay = (item: HabitEntry) => onDay(item, content.entryDate);
    const isAll = detail.entries.length < LISTED_ENTRIES;
    const theirs =
      this.own(detail).find(isOnDay) ??
      (isAll
        ? undefined
        : (await api.ownEntries(workspaceId, habitId, this.life.signal)).find(
            isOnDay
          ));
    if (!theirs) {
      // It is gone again already, and the next round finds an empty day.
      throw keyWasUsed(refusal) ? refusal : new RequestError('unavailable');
    }
    if (sameContent(theirs, content)) {
      this.pending = null;
      return this.confirmed(theirs, detail);
    }
    this.compare(theirs, null, null);
  }

  private async change(
    entry: HabitEntry,
    content: HabitEntryContent,
    detail: HabitDetailResponse,
    ownRevision: number | null = null,
    again = false
  ): Promise<void> {
    const { api, workspaceId } = this.options;
    await this.leaves();
    this.base = entry;
    this.sent = content;
    let saved: HabitEntry;
    try {
      saved = await api.updateEntry(
        workspaceId,
        entry,
        content,
        detail.tracker.primaryMetricKey,
        this.life.signal,
        ownRevision
      );
    } catch (error) {
      const failure = requestFailureOf(error, this.life.signal);
      const isOwn = ownRevision !== null;
      // A server that cannot compare the version has changed nothing.
      if (isOwn && failure === 'unavailable') this.stopFor(entry);
      if (failure !== 'conflict') throw error;
      if (again) throw new RequestError('unconfirmed');
      return this.changeLatest(entry, content, isOwn);
    }
    this.confirmed(saved, detail);
  }

  /** The entry changed after it was read a moment ago. */
  private async changeLatest(
    known: HabitEntry,
    content: HabitEntryContent,
    isOwn: boolean
  ): Promise<void> {
    const detail = await this.read();
    const latest = this.own(detail).find(({ id }) => id === known.id);
    if (!latest) {
      const all = detail.entries.length < LISTED_ENTRIES;
      throw new RequestError(all ? 'gone' : 'unconfirmed');
    }
    // A phone may repeat a request by itself; the first one was accepted.
    if (sameContent(content, latest)) return this.confirmed(latest, detail);
    // The same time does not make it the version that this phone wrote.
    if (isOwn) this.stopFor(latest);
    this.compare(latest, known, null);
    return this.change(latest, content, detail, null, true);
  }

  private confirmed(saved: HabitEntry, detail: HabitDetailResponse): void {
    this.base = saved;
    if (this.life.signal.aborted) return;
    const { userId, clock, onSaved } = this.options;
    onSaved?.(saved, habitTotalWith(detail, saved, userId, clock()));
  }

  /** Stops when the server's entry is neither known nor the person's own. */
  private compare(
    theirs: HabitEntry,
    known: HabitEntry | null,
    accepted: HabitEntryConflict | null
  ): void {
    const same = (item: HabitEntry | null | undefined) =>
      item?.id === theirs.id && item.updatedAt === theirs.updatedAt;
    // A change keeps the moment of an entry. Logging over it does not.
    const mine =
      this.sent !== null &&
      sameContent(this.sent, theirs) &&
      this.base?.id === theirs.id &&
      isSameMoment(this.base.occurredAt, theirs.occurredAt);
    if (same(known) || same(accepted?.theirs) || mine) return;
    this.stopFor(theirs);
  }

  /** Lets the person choose between `theirs` and what they entered. */
  private stopFor(theirs: HabitEntry): never {
    return this.ask({ kind: 'changed', theirs });
  }

  private ask(question: HabitEntryConflict): never {
    this.question = question;
    throw new RequestError('conflict');
  }

  private checkOlderDays(
    detail: HabitDetailResponse,
    content: HabitEntryContent
  ): void {
    if (mayHaveOlder(detail, content, habitToday(this.options.clock()))) {
      this.ask({ kind: 'maybe', theirs: null });
    }
  }

  private async read(): Promise<HabitDetailResponse> {
    const { api, workspaceId, habitId, clock, resume } = this.options;
    const { signal } = this.life;
    const today = habitToday(clock());
    try {
      return await api.detail(workspaceId, habitId, today, signal);
    } catch (error) {
      // The server refused the phone's date, not the kept entry, which waits.
      if (
        (resume || this.keptEntry) &&
        requestFailureOf(error, signal) === 'refused'
      ) {
        throw new RequestError('unavailable');
      }
      throw error;
    }
  }

  /** Only to log something new; whoever changes an entry has to see it. */
  private async readOrKnown(): Promise<HabitDetailResponse> {
    const { entryId, known, kept } = this.options;
    try {
      return await this.read();
    } catch (error) {
      const offline =
        requestFailureOf(error, this.life.signal) === 'offline' && kept;
      const detail = offline && !entryId ? known?.() : null;
      if (!detail) throw error;
      return detail;
    }
  }

  private own({ entries }: HabitDetailResponse): HabitEntry[] {
    return entries.filter(({ userId }) => userId === this.options.userId);
  }

  private patch(change: Partial<HabitEntryFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}

class DayTaken extends Error {}
