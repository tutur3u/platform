import { type HabitEntryContent, sameContent } from '../data/habits-api';
import type { KeptEntryList, WaitingEntry } from '../data/kept-entries';
import { RequestError } from '../data/workspace-requests';
import type { HabitEntryOutcome } from './habit-entry-options';
import type { PendingEntry } from './habit-entry-rules';

/** What the phone keeps of the one entry that is being saved. */
export class KeptCopy {
  private entry: Pick<PendingEntry, 'key' | 'content'> | null;
  /** It waits for a decision, and is not sent by itself. */
  private held = false;
  /** It is held only until it is known whether the person has to decide. */
  private guarded = false;

  constructor(
    private readonly kept: KeptEntryList | undefined,
    private readonly habitId: string,
    /** The kept entry that is sent again. */
    private readonly resume: WaitingEntry | undefined
  ) {
    this.entry = resume ?? null;
  }

  /** Null while the phone keeps nothing. */
  get key(): string | null {
    return this.entry?.key ?? null;
  }

  get isHeld(): boolean {
    return this.held;
  }

  has(content: HabitEntryContent): boolean {
    return this.entry !== null && sameContent(this.entry.content, content);
  }

  /**
   * Before the entry leaves the phone, so that closing the app loses nothing.
   * What was held is sent again by itself from here on.
   */
  async keep({ key, content, loggedAt }: PendingEntry): Promise<boolean> {
    const { kept, habitId } = this;
    if (!kept) return false;
    const isKept = this.key === key && this.has(content);
    if (isKept && !this.held) return true;
    try {
      // One that was taken back meanwhile must not come back.
      if (isKept && this.guarded) await kept.stop(key, null);
      else await kept.add({ key, habitId, content, loggedAt });
      this.entry = { key, content };
      this.held = false;
      this.guarded = false;
      return true;
    } catch {
      return false;
    }
  }

  /** Until the person decides. False when the phone could not keep it. */
  async hold(
    { key, content, loggedAt }: PendingEntry,
    sent: readonly HabitEntryContent[]
  ): Promise<boolean> {
    const { kept, habitId } = this;
    if (!kept) return true;
    try {
      await kept.hold({ key, habitId, content, loggedAt }, sent);
      this.entry = { key, content };
      this.held = true;
      return true;
    } catch {
      return false;
    }
  }

  /** Once the server has it, or never will. */
  async letGo(): Promise<void> {
    const { entry } = this;
    this.entry = null;
    this.held = false;
    this.guarded = false;
    if (!entry) return;
    // One that the phone cannot delete is sent again, which changes nothing.
    await this.kept?.confirmed(entry.key, entry.content).catch(() => {});
  }

  /**
   * Before a kept entry leaves the phone. Without the note, undoing it later
   * would take it for one that the server never got, so it is not sent.
   */
  async leaves(): Promise<void> {
    if (!this.kept || !this.entry) return;
    const may = await this.kept.sending(this.entry.key).catch(() => null);
    if (may === null) throw new RequestError('unavailable');
    // A form may say again what a round has sent meanwhile, under the same key.
    if (!may && this.resume) throw new RequestError('stopped');
  }

  /**
   * Keeps the entry under a new key in the place of `old`, in one step. With
   * `guard` it is held in that same step. The day is read again after it, and
   * what that finds must not be lost when the phone cannot keep it, or the app
   * ends.
   */
  async renew(
    old: string,
    { key, content, loggedAt }: PendingEntry,
    guard: boolean
  ): Promise<void> {
    const { kept, habitId } = this;
    // What the phone does not keep yet is kept before it is sent.
    if (!kept || !this.entry) return;
    const guarded = guard && !this.held && !this.resume?.stopped;
    const done = await kept
      .renew(old, { key, habitId, content, loggedAt }, guarded)
      .catch(() => null);
    if (done === null) throw new RequestError('unavailable');
    if (!done) throw new RequestError('stopped');
    this.entry = { key, content };
    this.guarded = this.guarded || guarded;
    this.held = this.held || guarded;
  }

  /** Sends it by itself again, unless `outcome` leaves it to the person. */
  async release(outcome: HabitEntryOutcome): Promise<void> {
    if (!this.guarded || !this.entry || outcome === 'saved') return;
    this.guarded = false;
    if (outcome === 'conflict' || outcome === 'dayTaken') return;
    try {
      await this.kept?.stop(this.entry.key, null);
      this.held = false;
    } catch {
      // Then the person decides.
    }
  }
}
