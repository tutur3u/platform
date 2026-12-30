import { getMessages, type Locale } from '../../l10n';
import type {
  CalendarRecurrenceEndType,
  CalendarRecurrenceFrequency,
  CalendarRecurrenceWeekday,
  MonthDayOverflow,
  WallDateTime,
} from '../../logic/calendar/types';
import { makeWallDateTime } from '../../logic/calendar/wall-time';
import { formatDateKey } from '../../logic/shared/zonedTime';
import type { SelectOption } from '../../ui';
import type { CalendarRecurrencePattern } from './partsTypes';
import {
  parseRecurrencePositiveInt,
  recurrenceFrequencyLabel,
} from './recurrencePattern';

export interface RecurrencePatternDraft {
  frequency: CalendarRecurrenceFrequency;
  intervalText: string;
  weekdays: readonly CalendarRecurrenceWeekday[];
  byWeekday: 'day' | 'weekday';
  monthDayText: string;
  weekIndex: string;
  month: string;
  monthDayOverflow: MonthDayOverflow;
  endType: CalendarRecurrenceEndType;
  countText: string;
  untilKey: string | null;
}

export const RECURRENCE_WEEKDAY_LABELS: Record<
  Locale,
  Record<CalendarRecurrenceWeekday, string>
> = {
  en: {
    MO: 'Mon',
    TU: 'Tue',
    WE: 'Wed',
    TH: 'Thu',
    FR: 'Fri',
    SA: 'Sat',
    SU: 'Sun',
  },
  vi: { MO: 'T2', TU: 'T3', WE: 'T4', TH: 'T5', FR: 'T6', SA: 'T7', SU: 'CN' },
};

const MONTH_LABELS: Record<Locale, readonly string[]> = {
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  vi: [
    'Tháng 1',
    'Tháng 2',
    'Tháng 3',
    'Tháng 4',
    'Tháng 5',
    'Tháng 6',
    'Tháng 7',
    'Tháng 8',
    'Tháng 9',
    'Tháng 10',
    'Tháng 11',
    'Tháng 12',
  ],
};

export function patternToDraft(
  pattern: CalendarRecurrencePattern
): RecurrencePatternDraft {
  return {
    frequency: pattern.frequency,
    intervalText: String(pattern.interval),
    weekdays: [...pattern.weekdays],
    byWeekday: pattern.byWeekday ? 'weekday' : 'day',
    monthDayText: String(pattern.monthDay),
    weekIndex: String(pattern.weekIndex),
    month: String(pattern.month),
    monthDayOverflow: pattern.monthDayOverflow,
    endType: pattern.endType,
    countText: String(pattern.count),
    untilKey: pattern.until ? formatDateKey(pattern.until) : null,
  };
}

export function recurrenceDraftsEqual(
  a: RecurrencePatternDraft,
  b: RecurrencePatternDraft
): boolean {
  return (
    a.frequency === b.frequency &&
    a.intervalText === b.intervalText &&
    a.byWeekday === b.byWeekday &&
    a.monthDayText === b.monthDayText &&
    a.weekIndex === b.weekIndex &&
    a.month === b.month &&
    a.monthDayOverflow === b.monthDayOverflow &&
    a.endType === b.endType &&
    a.countText === b.countText &&
    a.untilKey === b.untilKey &&
    a.weekdays.length === b.weekdays.length &&
    a.weekdays.every((day, idx) => day === b.weekdays[idx])
  );
}

export function parseUntilDateKey(key: string | null): WallDateTime | null {
  if (!key) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return makeWallDateTime(
    Number.parseInt(match[1] ?? '0', 10),
    Number.parseInt(match[2] ?? '1', 10),
    Number.parseInt(match[3] ?? '1', 10)
  );
}

export function draftToPattern(
  draft: RecurrencePatternDraft,
  weekStartsOn: CalendarRecurrenceWeekday | null
): CalendarRecurrencePattern {
  return {
    frequency: draft.frequency,
    interval: parseRecurrencePositiveInt(draft.intervalText),
    weekdays: draft.weekdays,
    byWeekday: draft.byWeekday === 'weekday',
    monthDay: parseRecurrencePositiveInt(draft.monthDayText),
    weekIndex: Number.parseInt(draft.weekIndex, 10),
    month: Number.parseInt(draft.month, 10),
    weekStartsOn,
    monthDayOverflow: draft.monthDayOverflow,
    endType: draft.endType,
    count: parseRecurrencePositiveInt(draft.countText),
    until: parseUntilDateKey(draft.untilKey),
  };
}

export interface RecurrenceSheetOptionSets {
  readonly frequencyOptions: readonly SelectOption<CalendarRecurrenceFrequency>[];
  readonly monthPatternOptions: readonly SelectOption<'day' | 'weekday'>[];
  readonly weekIndexOptions: readonly SelectOption<string>[];
  readonly overflowOptions: readonly SelectOption<MonthDayOverflow>[];
  readonly monthOptions: readonly SelectOption<string>[];
  readonly endingOptions: readonly SelectOption<CalendarRecurrenceEndType>[];
}

export function buildRecurrenceSheetOptions(
  locale: Locale
): RecurrenceSheetOptionSets {
  const m = getMessages(locale);
  return {
    frequencyOptions: [
      { value: 'daily', label: recurrenceFrequencyLabel('daily', locale) },
      { value: 'weekly', label: recurrenceFrequencyLabel('weekly', locale) },
      { value: 'monthly', label: recurrenceFrequencyLabel('monthly', locale) },
      { value: 'yearly', label: recurrenceFrequencyLabel('yearly', locale) },
    ],
    monthPatternOptions: [
      { value: 'day', label: m.calendarRecurrenceMonthDayPattern },
      { value: 'weekday', label: m.calendarRecurrenceMonthWeekdayPattern },
    ],
    weekIndexOptions: [
      { value: '1', label: m.calendarRecurrenceOrdinal1 },
      { value: '2', label: m.calendarRecurrenceOrdinal2 },
      { value: '3', label: m.calendarRecurrenceOrdinal3 },
      { value: '4', label: m.calendarRecurrenceOrdinal4 },
      { value: '-1', label: m.calendarRecurrenceOrdinalLast },
    ],
    overflowOptions: [
      { value: 'skip', label: m.calendarRecurrenceMonthDaySkip },
      { value: 'last-day', label: m.calendarRecurrenceMonthDayLast },
    ],
    monthOptions: MONTH_LABELS[locale].map((label, idx) => ({
      value: String(idx + 1),
      label,
    })),
    endingOptions: [
      { value: 'never', label: m.calendarRecurrenceEndNever },
      { value: 'count', label: m.calendarRecurrenceEndCount },
      { value: 'until', label: m.calendarRecurrenceEndUntil },
    ],
  };
}
