import { type HabitEntryContent, sameContent } from '../data/habits-api';
import type { KeptEntryList, WaitingEntry } from '../data/kept-entries';
import { RequestError } from '../data/workspace-requests';
import type { PendingEntry } from './habit-entry-rules';

/** What the phone keeps of the one entry that is being saved. */
export class KeptCopy {
  private entry: Pick<PendingEntry, 'key' | 'content'> | null;
  /** It waits for a decision, and is not sent by itself. */
  private held = false;
  /** The phone has noted that it looks for another entry on the day. */
  private checking: boolean;

  constructor(
    private readonly kept: KeptEntryList | undefined,
    private readonly habitId: string,
    /** The kept entry that is sent again. */
    private readonly resume: WaitingEntry | undefined
  ) {
    this.entry = resume ?? null;
    this.checking = this.isUncertain;
  }

  /** Null while the phone keeps nothing. */
  get key(): string | null {
    return this.entry?.key ?? null;
  }

  /** An earlier attempt may have met another entry without noting it. */
  get isUncertain(): boolean {
    return this.resume?.checking === true;
  }

  get isHeld(): boolean {
    return this.held;
  }

  has(content: HabitEntryContent): boolean {
    return this.entry !== null && sameContent(this.entry.content, content);
  }

  /**
   * Before the entry leaves the phone, so that closing the app loses nothing.
   * What was held is sent again by itself from here on. `checking` is for a day
   * that can get another entry until the server has this one.
   */
  async keep(
    { key, content, loggedAt }: PendingEntry,
    checking: boolean
  ): Promise<boolean> {
    const { kept, habitId } = this;
    if (!kept) return false;
    const isKept = this.key === key && this.has(content);
    if (isKept && !this.held) return true;
    try {
      await kept.add({ key, habitId, content, loggedAt }, checking);
      this.entry = { key, content };
      this.held = false;
      this.checking = checking;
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
      this.checking = false;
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
    this.checking = false;
    if (!entry) return;
    // One that the phone cannot delete is sent again, which changes nothing.
    await this.kept?.confirmed(entry.key, entry.content).catch(() => {});
  }

  /**
   * Before a kept entry leaves the phone. Without the note, undoing it later
   * would take it for one that the server never got, so it is not sent. Neither
   * is what the person changed meanwhile.
   */
  async leaves(): Promise<void> {
    if (!this.kept || !this.entry) return;
    const { key, content } = this.entry;
    const result = await this.kept.sending(key, content).catch(() => null);
    if (result === null) throw new RequestError('unavailable');
    // A form may say again what a round has sent meanwhile, under the same key.
    if (result === 'changed' || (result === 'missing' && this.resume)) {
      throw new RequestError('stopped');
    }
  }

  /**
   * Before the phone reads the day, and until `release`. Another entry there is
   * then not passed over when the phone can note nothing after that, or the app
   * ends. Without this note nothing is read.
   */
  async check(): Promise<void> {
    if (!this.kept || !this.entry || this.checking) return;
    if (this.held || this.resume?.stopped) return;
    const done = await this.kept.check(this.entry.key, true).catch(() => null);
    if (done === null) throw new RequestError('unavailable');
    if (!done && this.resume) throw new RequestError('stopped');
    this.checking = done;
  }

  /**
   * Keeps the entry under a new key in the place of `old`, in one step, and
   * with everything that is noted about it. What the person changed meanwhile is
   * kept instead, and waits for another attempt.
   */
  async renew(
    old: string,
    { key, content, loggedAt }: PendingEntry
  ): Promise<void> {
    const { kept, habitId } = this;
    // What the phone does not keep yet is kept before it is sent.
    if (!kept || !this.entry) return;
    const known = this.entry.content;
    let now: HabitEntryContent | null;
    try {
      now = await kept.renew(old, { key, habitId, content, loggedAt }, known);
    } catch {
      throw new RequestError('unavailable');
    }
    if (!now) throw new RequestError('stopped');
    this.entry = { key, content: now };
    if (!sameContent(now, content)) throw new RequestError('stopped');
  }

  /** After an attempt that met no other entry. It is sent by itself again. */
  async release(): Promise<void> {
    // What an earlier attempt met, nobody knows, so that note stays.
    if (!this.checking || !this.entry || this.isUncertain) return;
    const { key } = this.entry;
    const done = await this.kept?.check(key, false).catch(() => null);
    if (done !== null) this.checking = false;
  }
}
