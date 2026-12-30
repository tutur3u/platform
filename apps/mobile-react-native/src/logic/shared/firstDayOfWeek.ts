// Canonical first-day-of-week representation (ISO 1 = Monday .. 7 = Sunday)
// and preference resolution across Calendar and Time Tracker.

/** ISO day of week: 1 = Monday .. 7 = Sunday (matches Dart DateTime.weekday). */
export type FirstDayOfWeek = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** User/workspace preference values matching the database CHECK constraint. */
export type FirstDayOfWeekPreference =
  | 'auto'
  | 'sunday'
  | 'monday'
  | 'saturday';

/** Sunday-based weekday index (0 = Sunday, 1 = Monday, 6 = Saturday). */
export type FirstDayIndex = 0 | 1 | 6;

const MONDAY_LOCALES = new Set([
  'vi',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'nl',
  'ru',
  'pl',
  'uk',
  'cs',
  'sv',
  'da',
  'fi',
  'no',
  'hu',
  'ro',
  'bg',
  'hr',
  'sk',
  'sl',
  'et',
  'lv',
  'lt',
  'ja',
  'ko',
  'zh',
]);

const SATURDAY_LOCALES = new Set(['ar', 'he', 'fa']);

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

/** Auto-detects the default first day of week preference from a locale code. */
export function detectFirstDayOfWeekFromLocale(
  localeCode: string | null | undefined
): FirstDayOfWeekPreference {
  if (localeCode === null || localeCode === undefined) return 'sunday';
  if (MONDAY_LOCALES.has(localeCode)) return 'monday';
  if (SATURDAY_LOCALES.has(localeCode)) return 'saturday';
  return 'sunday';
}

/** Parses an API/database string into a `FirstDayOfWeekPreference`. */
export function parseFirstDayOfWeekPreference(
  value: string | null | undefined
): FirstDayOfWeekPreference {
  switch (value) {
    case 'sunday':
      return 'sunday';
    case 'monday':
      return 'monday';
    case 'saturday':
      return 'saturday';
    default:
      return 'auto';
  }
}

/**
 * Resolves the effective first day of week as a canonical ISO weekday (`1 | 6 | 7`)
 * using User > Workspace > Locale priority (Sunday = 7 fallback).
 */
export function resolveFirstDayOfWeek(
  userPreference: FirstDayOfWeekPreference,
  workspacePreference: FirstDayOfWeekPreference,
  localeCode?: string | null
): FirstDayOfWeek {
  const effective =
    userPreference !== 'auto'
      ? userPreference
      : workspacePreference !== 'auto'
        ? workspacePreference
        : detectFirstDayOfWeekFromLocale(localeCode);
  switch (effective) {
    case 'sunday':
    case 'auto':
      return 7;
    case 'monday':
      return 1;
    case 'saturday':
      return 6;
    default:
      return assertNever(effective);
  }
}

/**
 * Resolves the effective first day of week as a Sunday-based index (`0 | 1 | 6`)
 * using User > Workspace > Locale priority.
 */
export function resolveFirstDayOfWeekIndex(
  userPreference: FirstDayOfWeekPreference,
  workspacePreference: FirstDayOfWeekPreference,
  localeCode?: string | null
): FirstDayIndex {
  const iso = resolveFirstDayOfWeek(
    userPreference,
    workspacePreference,
    localeCode
  );
  if (iso === 1) return 1;
  if (iso === 6) return 6;
  return 0;
}

/** Converts canonical ISO weekday (1=Mon..7=Sun) to JS Date.getDay() index (0=Sun..6=Sat). */
export function firstDayOfWeekToJsIndex(
  day: FirstDayOfWeek
): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  return day === 7 ? 0 : day;
}

/** Converts JS Date.getDay() index (0=Sun..6=Sat) to canonical ISO weekday (1=Mon..7=Sun). */
export function jsIndexToFirstDayOfWeek(
  day: 0 | 1 | 2 | 3 | 4 | 5 | 6
): FirstDayOfWeek {
  return day === 0 ? 7 : day;
}

/** Normalizes either canonical ISO `1..7` or Sunday-based `0` to ISO `FirstDayOfWeek`. */
export function normalizeFirstDayOfWeek(
  day: FirstDayOfWeek | FirstDayIndex
): FirstDayOfWeek {
  return day === 0 ? 7 : day;
}
