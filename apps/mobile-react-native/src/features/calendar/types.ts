import type { SorbetHueName } from '../../ui';

export type CalendarViewMode =
  | 'agenda'
  | 'day'
  | 'threeDays'
  | 'week'
  | 'month';

export interface CalendarGuest {
  id: string;
  name: string;
  email?: string;
  statusLabel?: string;
  avatarUrl?: string | null;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  dateLabel: string;
  timeRangeLabel: string;
  /** Optional preformatted event length provided by domain logic (e.g., "1h 30m"). */
  durationLabel?: string;
  isAllDay?: boolean;
  isPast?: boolean;
  tone?: SorbetHueName;
  location?: string | null;
  description?: string | null;
  recurrenceSummary?: string | null;
  notice?: string | null;
  /** The connected calendar it comes from, such as Google Calendar. */
  sourceLabel?: string | null;
  guests?: readonly CalendarGuest[];
}

/**
 * Timed event positioned on a single day's vertical timeline.
 * `startMinutes` and `endMinutes` are elapsed minutes since local 00:00 of the
 * shown day (`0..dayDurationMinutes`, supporting 23h/24h/25h DST days):
 * negative values started on a prior day; values past `dayDurationMinutes`
 * extend past local midnight.
 */
export interface CalendarTimedEvent extends CalendarEventItem {
  isAllDay?: false;
  startMinutes: number;
  endMinutes: number;
}

/**
 * One hour slot in a day's vertical grid, provided by domain logic so
 * spring-forward (23h) and fall-back (25h) days render exact local labels.
 */
export interface CalendarHourSlot {
  key: string;
  label: string;
  startMinuteOffset: number;
  durationMinutes: number;
  isDstTransition?: boolean;
}

export interface CalendarAllDayEntry {
  event: CalendarEventItem;
  /** Inclusive 0-based index into the visible day columns. */
  startDayIndex: number;
  /** Inclusive 0-based index into the visible day columns. */
  endDayIndex: number;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
}

export interface CalendarDayColumn {
  dateKey: string;
  weekdayLabel: string;
  dayNumber: string;
  fullDateLabel: string;
  isToday?: boolean;
  isSelected?: boolean;
  /** Total elapsed minutes in this local calendar day (defaults to 1440; 1380/1500 on DST days). */
  dayDurationMinutes?: number;
  /** Ordered local hour slots for this day. */
  hours: readonly CalendarHourSlot[];
  /** Elapsed minutes from local day start to "now", when this day is today. */
  currentMinutes?: number | null;
  timedEvents: readonly CalendarTimedEvent[];
}

export interface CalendarMonthDay {
  dateKey: string;
  dayNumber: string;
  fullDateLabel: string;
  isInFocusedMonth: boolean;
  isToday?: boolean;
  isSelected?: boolean;
  events: readonly CalendarEventItem[];
}

export interface CalendarAgendaDay {
  dateKey: string;
  dayNumber: string;
  label: string;
  dateSubtitle: string;
  isToday?: boolean;
  nowTimeLabel?: string | null;
  events: readonly CalendarEventItem[];
}
