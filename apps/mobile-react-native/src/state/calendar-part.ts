import {
  CalendarError,
  type CalendarFailure,
  type CalendarRange,
  type CalendarRows,
} from '../data/calendar-api';
import type { CalendarEvent } from '../logic/calendar';
import {
  type CalendarPages,
  failPages,
  fillPages,
  groupMonths,
  MONTHS_PER_REQUEST,
  type MonthRange,
  pagesToLoad,
  rangeOfMonths,
  startPages,
} from './calendar-pages';

/** The months read so far of either single events or repeating ones. */
export class CalendarPart<T> {
  pages: CalendarPages<T> = new Map();
  private runs = 0;
  /** Fewer once the server said that an answer would be too large. */
  private monthsPerRequest = MONTHS_PER_REQUEST;

  constructor(
    private readonly options: {
      read: (range: CalendarRange) => Promise<CalendarRows<T>>;
      eventOf: (item: T) => CalendarEvent;
      changed: () => void;
      failed: (failure: CalendarFailure) => void;
      now: () => number;
    }
  ) {}

  async show(
    months: MonthRange,
    staleBefore: number,
    force: boolean
  ): Promise<void> {
    const missing = pagesToLoad(this.pages, months, staleBefore, force);
    if (missing.length === 0) return;
    const run = ++this.runs;
    this.set(startPages(this.pages, missing, run));
    await Promise.all(
      groupMonths(missing, this.monthsPerRequest).map((group) =>
        this.load(group, run)
      )
    );
  }

  set(pages: CalendarPages<T>): void {
    this.pages = pages;
    this.options.changed();
  }

  private async load(group: MonthRange, run: number): Promise<void> {
    const { read, eventOf, failed, now } = this.options;
    try {
      const rows = await read(rangeOfMonths(...group));
      this.set(fillPages(this.pages, group, run, rows, eventOf, now()));
    } catch (error) {
      const failure = calendarFailureOf(error);
      if (failure === 'stopped') return;
      const [first, last] = group;
      if (failure === 'tooLarge' && last > first) {
        const half = Math.ceil((last - first + 1) / 2);
        this.monthsPerRequest = Math.min(this.monthsPerRequest, half);
        await this.load([first, first + half - 1], run);
        await this.load([first + half, last], run);
        return;
      }
      this.set(failPages(this.pages, group, run, failure));
      failed(failure);
    }
  }
}

export function calendarFailureOf(error: unknown): CalendarFailure {
  return error instanceof CalendarError ? error.failure : 'unavailable';
}
