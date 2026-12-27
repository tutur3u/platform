import type { Note } from './calls.ts';
import type { Counts } from './import.ts';
import type { ThisMac } from './this-mac.ts';

const DAY = 86_400_000;
const REMIND_AFTER = 30 * DAY;

/** Which one line Home shows, and what a click on it changes. */
export class Notes {
  readonly #mac: ThisMac;
  readonly #now: () => number;
  /** The menu shows whether the reminder is on. */
  onReminds: () => void = () => {};
  #imported: Counts | null = null;
  #copyFailed = false;
  /** Closed for as long as the app runs. */
  readonly #closed = new Set<Note['is']>();

  readonly #banner?: { dismissed(): boolean; dismiss(): void };

  constructor(
    mac: ThisMac,
    now: () => number,
    banner?: { dismissed(): boolean; dismiss(): void }
  ) {
    this.#banner = banner;
    this.#mac = mac;
    this.#now = now;
  }

  imported(counts: Counts): void {
    this.#imported = counts;
  }
  copyFailed(): void {
    this.#copyFailed = true;
  }
  exported(): void {
    this.#mac.setSetting('exported_at', this.#now());
  }

  get reminds(): boolean {
    return this.#mac.setting('remind') !== 'off';
  }
  set reminds(on: boolean) {
    this.#mac.setSetting('remind', on ? 'on' : 'off');
    this.onReminds();
  }

  /** Never two lines. The first that fits is the one to show. */
  current(signedIn: boolean): Note | null {
    const { store, older } = this.#mac;
    if (this.#imported) {
      const { added, copied, broughtBack, trash } = this.#imported;
      return { is: 'imported', added, copied, broughtBack, trash };
    }
    if (this.#copyFailed && this.#isOpen('copy-failed'))
      return { is: 'copy-failed' };
    if (older !== null && this.#isOpen('older'))
      return { is: 'older', changed: older };
    const { entries, nearlyFull } = store?.used() ?? { entries: 0 };
    if (nearlyFull && this.#isOpen('nearly-full')) return { is: 'nearly-full' };
    const reminder = entries > 0 ? this.#reminder() : null;
    if (reminder) return reminder;
    if (signedIn) return this.#isOpen('stays') ? { is: 'stays' } : null;
    if (entries === 0)
      return this.#banner?.dismissed() || this.#closed.has('first')
        ? null
        : { is: 'first' };
    return this.#isOpen('here') ? { is: 'here' } : null;
  }

  /** The click on "Close", or on "Stop reminding me". */
  close(signedIn: boolean): void {
    const note = this.current(signedIn);
    if (!note) return;
    if (note.is === 'imported') this.#imported = null;
    else if (note.is === 'never' || note.is === 'old') this.reminds = false;
    else this.#closed.add(note.is);
    if (note.is === 'first') this.#banner?.dismiss();
    // These two say the same every time, so once is enough for good.
    if (note.is === 'here' || note.is === 'stays') {
      const names = new Set([...this.#closedForGood(), note.is]);
      this.#mac.setSetting('closed_notes', [...names].join());
    }
  }

  #isOpen(name: Note['is']): boolean {
    return !this.#closed.has(name) && !this.#closedForGood().includes(name);
  }
  #closedForGood(): string[] {
    return (this.#mac.setting('closed_notes') ?? '').split(',').filter(Boolean);
  }

  /** Only if something changed that no export holds yet. */
  #reminder(): Note | null {
    const { store } = this.#mac;
    if (!store || !this.reminds) return null;
    const exported = Number(this.#mac.setting('exported_at')) || null;
    if (exported === null) {
      const first = store.firstEntry() ?? this.#now();
      return this.#now() - first > REMIND_AFTER ? { is: 'never' } : null;
    }
    const age = this.#now() - exported;
    // The clock was ahead then. From today on, it counts again.
    if (age < 0) this.exported();
    if (age <= REMIND_AFTER || (store.lastChange() ?? 0) <= exported)
      return null;
    return { is: 'old', days: Math.floor(age / DAY) };
  }
}
