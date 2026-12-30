import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import {
  getZonedParts,
  parseDateKey,
  parseTimestamp,
  resolveWallTimeToUtcMs,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import type { SorbetHueName } from '../../ui';
import {
  TIME_CATEGORY_COLOR_TOKENS,
  type TimeCategoryColorToken,
} from './partsTypes';

/** Extracts a safe, single-line error message with a localized fallback. */
export function extractSafeErrorMessage(
  error: unknown,
  fallback: string
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'object' &&
          error !== null &&
          'message' in error &&
          typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : null;
  if (!raw) return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (cleaned.length === 0 || cleaned.length > 240) return fallback;
  return cleaned;
}

/**
 * Returns the checked `https://` href if `raw` is a valid https URL with a host,
 * or `null` for http, file, javascript, credentials, or malformed strings.
 */
export function verifyHttpsProofUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (parsed === null || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

/** Formats byte counts into compact human-readable sizes (B / KB / MB). */
export function formatProofFileSize(
  sizeBytes: number | null | undefined,
  unknownLabel: string
): string {
  if (
    sizeBytes === null ||
    sizeBytes === undefined ||
    !Number.isFinite(sizeBytes) ||
    sizeBytes < 0
  ) {
    return unknownLabel;
  }
  const whole = Math.floor(sizeBytes);
  if (whole < 1024) return `${whole} B`;
  if (whole < 1024 * 1024) {
    return `${(whole / 1024).toFixed(whole >= 10 * 1024 ? 0 : 1)} KB`;
  }
  return `${(whole / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Computes whole-second duration between two UTC epoch timestamps.
 * Returns `null` when either timestamp is invalid or end is not strictly after start.
 */
export function computeWholeSecondDuration(
  startMs: number,
  endMs: number
): number | null {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return null;
  }
  const diffMs = endMs - startMs;
  if (diffMs <= 0) {
    return null;
  }
  return Math.floor(diffMs / 1000);
}

/** Formats a whole-second duration using Flutter's compact timer units. */
export function formatWholeSecondsCompact(
  totalSeconds: number,
  locale: Locale
): string {
  const m = getMessages(locale);
  const whole = Math.max(0, Math.floor(totalSeconds));
  if (whole <= 0) {
    return `0${m.timerMinuteUnitShort}`;
  }
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  if (hours > 0) {
    return `${hours}${m.timerHourUnitShort} ${minutes}${m.timerMinuteUnitShort}`;
  }
  if (minutes > 0) {
    return `${minutes}${m.timerMinuteUnitShort}`;
  }
  return seconds > 0
    ? m.timerHeatmapLessThanMinute
    : `0${m.timerMinuteUnitShort}`;
}

/** Formats whole seconds for request/session duration displays (e.g. `1h 45m`, `45m`, `30s`). */
export function formatWholeSecondsDetailed(
  totalSeconds: number,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return m.timerInvalidDuration;
  }
  const whole = Math.floor(totalSeconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  if (hours > 0) {
    return seconds > 0
      ? `${hours}${m.timerHourUnitShort} ${minutes}${m.timerMinuteUnitShort} ${seconds}s`
      : `${hours}${m.timerHourUnitShort} ${minutes}${m.timerMinuteUnitShort}`;
  }
  if (minutes > 0) {
    return seconds > 0
      ? `${minutes}${m.timerMinuteUnitShort} ${seconds}s`
      : `${minutes}${m.timerMinuteUnitShort}`;
  }
  return `${seconds}s`;
}

export interface ZonedWallInput {
  readonly dateText: string;
  readonly timeText: string;
}

/** Converts an ISO timestamp into editable `YYYY-MM-DD` and `HH:MM` (or `HH:MM:SS` when seconds are non-zero) in `timeZone`. */
export function isoToZonedWallInput(
  iso: string | null | undefined,
  timeZone: string
): ZonedWallInput | null {
  const parsed = parseTimestamp(iso);
  if (!parsed) return null;
  const parts = getZonedParts(parsed, timeZone);
  const y = String(parts.year).padStart(4, '0');
  const mo = String(parts.month).padStart(2, '0');
  const d = String(parts.day).padStart(2, '0');
  const h = String(parts.hour).padStart(2, '0');
  const mi = String(parts.minute).padStart(2, '0');
  const timeText =
    parts.second !== 0
      ? `${h}:${mi}:${String(parts.second).padStart(2, '0')}`
      : `${h}:${mi}`;
  return { dateText: `${y}-${mo}-${d}`, timeText };
}

/**
 * Resolves user-typed `YYYY-MM-DD` and `HH:MM` (or `HH:MM:SS`) in `timeZone`
 * to a UTC epoch millisecond using the shared `zonedTime` resolver:
 * - DST spring-forward nonexistent wall times advance to the next valid instant.
 * - DST fall-back ambiguous wall times resolve to the first (earlier) occurrence.
 */
export function parseZonedWallInputToUtcMs(
  dateText: string,
  timeText: string,
  timeZone: string
): number | null {
  const date = parseDateKey(dateText);
  if (!date) return null;
  const trimmedTime = timeText.trim();
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmedTime);
  if (!timeMatch) return null;

  const hour = Number.parseInt(timeMatch[1] ?? '', 10);
  const minute = Number.parseInt(timeMatch[2] ?? '', 10);
  const second = timeMatch[3] ? Number.parseInt(timeMatch[3], 10) : 0;
  if (
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  return resolveWallTimeToUtcMs(
    {
      year: date.year,
      month: date.month,
      day: date.day,
      hour,
      minute,
      second,
      millisecond: 0,
    },
    timeZone,
    'next-valid'
  );
}

/** Formats a UTC timestamp in `timeZone` as `M/D/YYYY HH:MM` (matching Flutter edit_request_dialog). */
export function formatZonedDateTimeDisplay(
  utcMs: number,
  timeZone: string
): string {
  const parts = getZonedParts(new Date(utcMs), timeZone);
  const h = String(parts.hour).padStart(2, '0');
  const mi = String(parts.minute).padStart(2, '0');
  return `${parts.month}/${parts.day}/${parts.year} ${h}:${mi}`;
}

/** Formats an ISO timestamp in `timeZone` as `M/D HH:MM` for activity field diffs. */
export function formatZonedShortDateTime(
  iso: string | null | undefined,
  timeZone: string
): string | null {
  const parsed = parseTimestamp(iso);
  if (!parsed) return null;
  const parts = getZonedParts(parsed, timeZone);
  const h = String(parts.hour).padStart(2, '0');
  const mi = String(parts.minute).padStart(2, '0');
  return `${parts.month}/${parts.day} ${h}:${mi}`;
}

/** Formats an ISO timestamp in `timeZone` as short month/day for task hints. */
export function formatZonedShortDate(
  iso: string | null | undefined,
  timeZone: string,
  locale: Locale
): string | null {
  const parsed = parseTimestamp(iso);
  if (!parsed) return null;
  const parts = getZonedParts(parsed, timeZone);
  return locale === 'vi'
    ? `${parts.day}/${parts.month}`
    : `${parts.month}/${parts.day}`;
}

/** Computes clamped 0..1 elapsed progress for FocusTimerRing from whole seconds. */
export function computeFocusRingProgress(
  remainingSeconds: number,
  totalSeconds: number
): number {
  const wholeTotal = Math.floor(totalSeconds);
  const wholeRemaining = Math.floor(remainingSeconds);
  if (!Number.isFinite(wholeTotal) || wholeTotal <= 0) {
    return 0;
  }
  const clampedRemaining = Math.max(0, Math.min(wholeTotal, wholeRemaining));
  return Math.max(0, Math.min(1, 1 - clampedRemaining / wholeTotal));
}

/** Normalizes any raw category color token to one of Flutter's 14 canonical tokens, or `null`. */
export function normalizeCategoryColorToken(
  raw: string | null | undefined
): TimeCategoryColorToken | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .replace(/^DYNAMIC/, '');
  const canonical = cleaned === 'GREY' ? 'GRAY' : cleaned;
  return (TIME_CATEGORY_COLOR_TOKENS as readonly string[]).includes(canonical)
    ? (canonical as TimeCategoryColorToken)
    : null;
}

/** Maps all 14 Flutter category color tokens onto valid Sorbet hues (`theme.hues`). */
export function categoryTokenToSorbetHue(
  token: TimeCategoryColorToken | string | null | undefined
): SorbetHueName {
  const normalized = normalizeCategoryColorToken(token);
  switch (normalized) {
    case 'RED':
      return 'red';
    case 'ORANGE':
      return 'orange';
    case 'YELLOW':
      return 'yellow';
    case 'LIME':
    case 'GREEN':
      return 'green';
    case 'TEAL':
    case 'CYAN':
      return 'teal';
    case 'SKY':
    case 'BLUE':
      return 'blue';
    case 'INDIGO':
    case 'PURPLE':
      return 'purple';
    case 'PINK':
    case 'ROSE':
      return 'pink';
    case 'GRAY':
    default:
      return 'gray';
  }
}

/** Returns the exact Flutter localized label for a category color token. */
export function categoryTokenLabel(
  token: TimeCategoryColorToken,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (token) {
    case 'RED':
      return m.taskBoardDetailColorRed;
    case 'ORANGE':
      return m.taskBoardDetailColorOrange;
    case 'YELLOW':
      return m.taskBoardDetailColorYellow;
    case 'LIME':
      return m.timerCategoryColorLime;
    case 'GREEN':
      return m.taskBoardDetailColorGreen;
    case 'TEAL':
      return m.timerCategoryColorTeal;
    case 'CYAN':
      return m.taskBoardDetailColorCyan;
    case 'SKY':
      return m.timerCategoryColorSky;
    case 'BLUE':
      return m.taskBoardDetailColorBlue;
    case 'INDIGO':
      return m.taskBoardDetailColorIndigo;
    case 'PURPLE':
      return m.taskBoardDetailColorPurple;
    case 'PINK':
      return m.taskBoardDetailColorPink;
    case 'ROSE':
      return m.timerCategoryColorRose;
    case 'GRAY':
      return m.taskBoardDetailColorGray;
  }
}

const EN_SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const EN_LONG_MONTHS = [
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
] as const;

/** Formats a month label matching Flutter's `activity_heatmap/utils.dart`. */
export function formatHeatmapMonthShort(
  month: number,
  locale: Locale,
  narrowColumn: boolean
): string {
  const m = getMessages(locale);
  if (locale === 'vi') {
    return formatMessage(
      narrowColumn
        ? m.timerHeatmapMonthNarrowColumn
        : m.timerHeatmapMonthCompact,
      { month },
      locale
    );
  }
  return EN_SHORT_MONTHS[month - 1] ?? String(month);
}

/** Formats `Month Year` heading for heatmap calendar and compact cards. */
export function formatHeatmapMonthYear(
  date: Pick<CalendarDate, 'year' | 'month'>,
  locale: Locale
): string {
  if (locale === 'vi') {
    return `Tháng ${date.month} ${date.year}`;
  }
  return `${EN_LONG_MONTHS[date.month - 1] ?? String(date.month)} ${date.year}`;
}

/** Formats a relative timestamp for request activity items (matching request_activity_section.dart). */
export function formatActivityRelativeTime(
  createdAtIso: string,
  now: Date,
  timeZone: string,
  locale: Locale
): string {
  const created = parseTimestamp(createdAtIso);
  if (!created) return '';
  const m = getMessages(locale);
  const diffSeconds = Math.floor((now.getTime() - created.getTime()) / 1000);
  const diffDays = Math.floor(diffSeconds / 86_400);
  if (diffDays > 7) {
    const parts = getZonedParts(created, timeZone);
    return `${parts.month}/${parts.day}/${parts.year}`;
  }
  if (diffDays >= 1) {
    return formatMessage(m.notificationsDaysAgo, { count: diffDays }, locale);
  }
  const diffHours = Math.floor(diffSeconds / 3600);
  if (diffHours >= 1) {
    return formatMessage(m.notificationsHoursAgo, { count: diffHours }, locale);
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes >= 1) {
    return formatMessage(
      m.notificationsMinutesAgo,
      { count: diffMinutes },
      locale
    );
  }
  return m.notificationsJustNow;
}
