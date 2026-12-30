// Mirrors apps/mobile/lib/data/models/calendar_event.dart, calendar_recurrence.dart, features/calendar/cubit/calendar_state.dart, and features/settings/cubit/calendar_settings_state.dart

import type {
  FirstDayIndex,
  FirstDayOfWeek,
  FirstDayOfWeekPreference,
} from '../shared/firstDayOfWeek';
import type { CalendarDate, WallDateTime } from '../shared/zonedTime';

export type {
  FirstDayIndex,
  FirstDayOfWeek,
  FirstDayOfWeekPreference,
  WallDateTime,
};

export type CalendarDay = CalendarDate;

export const CALENDAR_LOCATION_MAX_LENGTH = 500;
export const MS_PER_CALENDAR_DAY = 86_400_000;

export const CALENDAR_RECURRENCE_WEEKDAYS = [
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
] as const;

export type CalendarRecurrenceWeekday =
  (typeof CALENDAR_RECURRENCE_WEEKDAYS)[number];

export type CalendarViewMode =
  | 'day'
  | 'threeDays'
  | 'week'
  | 'month'
  | 'agenda'
  | 'year';

export type WorkingLocationKind = 'home' | 'office' | 'school' | 'custom';

export type CalendarRecurrenceFrequency =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'yearly';

export type CalendarRecurrenceEndType = 'never' | 'count' | 'until';

export type CalendarRecurrenceScope = 'this' | 'future' | 'all';

export type MonthDayOverflow = 'skip' | 'last-day';

export interface CalendarDateRange {
  readonly start: CalendarDay;
  readonly end: CalendarDay;
}

export type CalendarConnectionKind = 'google' | 'microsoft' | 'other';

export interface CalendarEvent {
  readonly id: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly location: string | null;
  readonly startAt: Date | null;
  readonly endAt: Date | null;
  readonly color: string | null;
  readonly sourceColor: string | null;
  readonly sourceCalendarId: string | null;
  readonly provider: string | null;
  /** The account it was copied from; null for Tuturuuu's own events. */
  readonly connectedTo?: CalendarConnectionKind | null;
  /** The calendar's ID in that account. */
  readonly externalCalendarId?: string | null;
  readonly schedulingMetadata: Readonly<Record<string, unknown>> | null;
  readonly wsId: string | null;
  readonly createdAt: Date | null;
  readonly isAllDayOverride: boolean | null;
  /** The server sent this event's text still encrypted; the text is null. */
  readonly textUnreadable?: boolean;
}

export interface ProjectedCalendarEvent {
  readonly event: CalendarEvent;
  readonly wallStart: WallDateTime | null;
  readonly wallEnd: WallDateTime | null;
  readonly isAllDay: boolean;
}

export interface CalendarRecurrenceRule {
  readonly frequency: CalendarRecurrenceFrequency;
  readonly interval: number;
  readonly timeZone: string;
  readonly weekStartsOn: string | null;
  readonly weekdays: readonly CalendarRecurrenceWeekday[] | null;
  readonly monthDay: number | null;
  readonly monthDayOverflow: MonthDayOverflow | null;
  readonly weekIndex: number | null;
  readonly month: number | null;
  readonly endType: CalendarRecurrenceEndType;
  readonly count: number | null;
  readonly until: string | null;
}

export interface CalendarRecurrenceAnchor {
  readonly startLocal: string;
  readonly endLocal: string;
  readonly allDay: boolean;
}

export interface NativeCalendarSeries {
  readonly id: string;
  readonly revision: number;
  readonly rule: CalendarRecurrenceRule;
  readonly anchor: CalendarRecurrenceAnchor;
  readonly title: string;
  readonly description: string;
  readonly location: string | null;
  readonly color: string | null;
  readonly isProviderSeries: boolean;
}

export interface CalendarSeriesOccurrence {
  readonly event: CalendarEvent;
  readonly seriesId: string;
  readonly seriesRevision: number;
  readonly originalStartLocal: string;
  readonly rule: CalendarRecurrenceRule;
  readonly isException: boolean;
  readonly isProviderSeries: boolean;
}

export function getCalendarEventPlace(event: CalendarEvent): string | null {
  if (event.location === null) return null;
  const trimmed = event.location.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isCalendarEventAllDay(event: CalendarEvent): boolean {
  if (event.isAllDayOverride !== null) return event.isAllDayOverride;
  if (event.startAt === null || event.endAt === null) return false;
  const durationMs = event.endAt.getTime() - event.startAt.getTime();
  return durationMs > 0 && durationMs % MS_PER_CALENDAR_DAY === 0;
}

export function getWorkingLocationKind(
  event: CalendarEvent
): WorkingLocationKind | null {
  const meta = event.schedulingMetadata;
  if (meta !== null && meta['google_event_type'] === 'workingLocation') {
    const locType = meta['google_working_location_type'];
    if (locType === 'homeOffice') return 'home';
    if (locType === 'officeLocation') return 'office';
    if (locType === 'customLocation') {
      const label = meta['google_working_location_label'];
      if (
        typeof label === 'string' &&
        label.trim().toLowerCase() === 'school'
      ) {
        return 'school';
      }
    }
    return 'custom';
  }
  if (!isCalendarEventAllDay(event)) return null;
  switch (event.title?.trim().toLowerCase()) {
    case 'home':
      return 'home';
    case 'office':
    case 'work':
      return 'office';
    case 'school':
      return 'school';
    default:
      return null;
  }
}
