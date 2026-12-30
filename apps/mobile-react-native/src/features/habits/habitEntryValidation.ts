import { formatMessage, type Locale, type Messages } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import type { HabitTargetPeriod } from '../../logic/habits';
import {
  compareCalendarDates,
  formatDateKey,
  getZonedParts,
  parseDateKey,
  parseTimestamp,
} from '../../logic/shared/zonedTime';
import type { HabitNumericFieldBounds } from './entryTypes';
import { parseHabitNonNegativeDecimal } from './habitPeriodMetrics';
import { formatHabitCompactNumber } from './habitTemplates';

/** Matches apps/tasks/src/lib/habit-trackers/schemas.ts */
export const MAX_HABIT_ENTRY_NOTE_LENGTH = 500;
export const MAX_HABIT_ENTRY_TAGS = 8;
export const MAX_HABIT_ENTRY_TAG_LENGTH = 40;
export const MAX_HABIT_ENTRY_NUMBER = 1_000_000_000;

/** Matches apps/mobile/lib/features/habits/widgets/habit_tracker_entry_sheet.dart */
export const MIN_HABIT_ENTRY_DATE = '2020-01-01';
export const MAX_HABIT_ENTRY_DATE = '2100-12-31';

export function resolveDefaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Resolves today's YYYY-MM-DD calendar day in the person's own IANA time zone. */
export function resolveHabitEntryToday(now: Date, timeZone: string): string {
  const parts = getZonedParts(now, timeZone);
  return formatDateKey({
    year: parts.year,
    month: parts.month,
    day: parts.day,
  });
}

/** Formats an ISO timestamp as HH:mm in the person's own IANA time zone. */
export function formatZonedTimeOfDay(
  isoTimestamp: string | null | undefined,
  timeZone: string
): string | null {
  if (!isoTimestamp) return null;
  const parsed = parseTimestamp(isoTimestamp);
  if (!parsed) return null;
  const parts = getZonedParts(parsed, timeZone);
  const hh = String(parts.hour).padStart(2, '0');
  const mm = String(parts.minute).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatPeriodLabel(
  targetPeriod: HabitTargetPeriod,
  m: Messages
): string {
  return targetPeriod === 'daily' ? m.habitsPeriodDaily : m.habitsPeriodWeekly;
}

/** Formats a finite number into a clean locale-safe editable decimal string (never compact "1.5K"). */
export function formatEditableHabitNumber(
  value: number,
  locale: Locale
): string {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const text = String(safe);
  return toAmountInputText(text, locale === 'vi' ? ',' : '.');
}

/**
 * Validates `entryDate` using shared calendar parsing (`parseDateKey`) and checks
 * picker bounds (`2020-01-01..2100-12-31`). Days before the habit's start date
 * are accepted, as the server does.
 */
export function validateHabitEntryDate(
  rawDate: string,
  m: Messages
): string | null {
  const parsed = parseDateKey(rawDate);
  if (!parsed) {
    return m.habitsEntryDateInvalid;
  }
  const minDate = parseDateKey(MIN_HABIT_ENTRY_DATE);
  const maxDate = parseDateKey(MAX_HABIT_ENTRY_DATE);
  if (
    (minDate && compareCalendarDates(parsed, minDate) < 0) ||
    (maxDate && compareCalendarDates(parsed, maxDate) > 0)
  ) {
    return m.habitsEntryDateInvalid;
  }
  return null;
}

export type ParseHabitEntryNumberResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly error: string };

/**
 * Parses a numeric entry through the one shared locale-aware parser
 * (`parseHabitNonNegativeDecimal`), supporting both comma and dot decimals,
 * never guessing invalid text, and explaining out-of-range values at the field.
 */
export function parseHabitEntryNumber(
  raw: string,
  locale: Locale,
  bounds: HabitNumericFieldBounds | undefined,
  m: Messages
): ParseHabitEntryNumberResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: m.habitsQuickLogValueRequired };
  }

  const min = bounds?.min ?? 0;
  const minExclusive = bounds?.minExclusive ?? false;
  const max = bounds?.max ?? MAX_HABIT_ENTRY_NUMBER;

  const isNegative = trimmed.startsWith('-');
  const unsignedPart = isNegative ? trimmed.slice(1).trim() : trimmed;
  const parsedUnsigned = parseHabitNonNegativeDecimal(unsignedPart, locale);

  if (parsedUnsigned === null) {
    return { ok: false, error: m.habitsFormInvalidNumber };
  }

  const value =
    isNegative && parsedUnsigned !== 0 ? -parsedUnsigned : parsedUnsigned;

  if (minExclusive ? value <= min : value < min) {
    const minLabel = formatEditableHabitNumber(min, locale);
    return {
      ok: false,
      error: minExclusive
        ? formatMessage(m.habitsEntryNumberGreaterThan, { min: minLabel })
        : formatMessage(m.habitsEntryNumberMin, { min: minLabel }),
    };
  }

  if (value > max) {
    return {
      ok: false,
      error: formatMessage(m.habitsEntryNumberMax, {
        max: formatHabitCompactNumber(max),
      }),
    };
  }

  return { ok: true, value };
}

/**
 * Applies a quick-increment chip to the currently typed text. Empty input starts
 * from 0; unparseable input is never guessed and returns a field error instead.
 */
export function applyHabitQuickIncrement(
  currentText: string,
  increment: number,
  locale: Locale,
  bounds: HabitNumericFieldBounds | undefined,
  m: Messages
):
  | { readonly ok: true; readonly nextText: string; readonly value: number }
  | { readonly ok: false; readonly error: string } {
  const trimmed = currentText.trim();
  let baseValue = 0;

  if (trimmed.length > 0) {
    const parsed = parseHabitEntryNumber(trimmed, locale, bounds, m);
    if (!parsed.ok) {
      return parsed;
    }
    baseValue = parsed.value;
  }

  const nextValue = Math.round((baseValue + increment) * 1_000_000) / 1_000_000;
  const max = bounds?.max ?? MAX_HABIT_ENTRY_NUMBER;
  if (nextValue > max) {
    return {
      ok: false,
      error: formatMessage(m.habitsEntryNumberMax, {
        max: formatHabitCompactNumber(max),
      }),
    };
  }

  return {
    ok: true,
    nextText: formatEditableHabitNumber(nextValue, locale),
    value: nextValue,
  };
}
