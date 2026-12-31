import { type CalendarFailure } from '../data/calendar-api';
import { calendarFailureOf } from './calendar-part';

/** One thing the calendar reads besides its events, with the latest answer. */
export class CalendarDetail<T> {
  private run = 0;
  private askedAt: number | null = null;

  constructor(
    private readonly options: {
      read: () => Promise<T>;
      changed: (value: T) => void;
      failed: (failure: CalendarFailure) => void;
      now: () => number;
    }
  ) {}

  async show(staleBefore: number, force: boolean): Promise<void> {
    const { read, changed, failed, now } = this.options;
    if (!force && this.askedAt !== null && this.askedAt >= staleBefore) return;
    this.askedAt = now();
    const run = ++this.run;
    try {
      const value = await read();
      if (run === this.run) changed(value);
    } catch (error) {
      const failure = calendarFailureOf(error);
      if (failure === 'stopped' || run !== this.run) return;
      // The next view asks again.
      this.askedAt = null;
      failed(failure);
    }
  }

  /** Puts a newer value in place. An answer still on its way is older. */
  set(value: T): void {
    this.run++;
    this.options.changed(value);
  }
}
