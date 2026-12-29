import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  addCalendarDays,
  compareCalendarDates,
  formatDateKey,
  getZonedParts,
  matchesFoldedSearch,
  parseDateKey,
  parseHttpUrl,
  parseTimestamp,
  type CalendarDate,
} from '../../logic/shared';
import type { IconName, SorbetHueName } from '../../ui';
import type {
  ProfileActionResult,
  ProfileCreditsData,
  ProfileDailyActivity,
  ProfileFocusTimeStats,
  ProfileOverviewIdentity,
  ProfileSharedActivityMember,
  ProfileTimelineFilter,
  ProfileTimelineItem,
  ProfileTimelineOpenableType,
  ProfileTimelineSource,
} from './partsTypes';

export const DEFAULT_TIMELINE_FILTER: ProfileTimelineFilter = {
  todayOnly: false,
  source: null,
  query: '',
};

export const TIMELINE_SOURCES: readonly ProfileTimelineSource[] = [
  'tasks',
  'calendar',
  'finance',
  'notes',
];

export const TIMELINE_SOURCE_TO_TYPE: Readonly<
  Record<ProfileTimelineSource, ProfileTimelineOpenableType>
> = {
  tasks: 'task',
  calendar: 'calendar',
  finance: 'transaction',
  notes: 'note',
};

const OPENABLE_TYPES: ReadonlySet<string> =
  new Set<ProfileTimelineOpenableType>([
    'task',
    'transaction',
    'note',
    'calendar',
  ]);

/** Validates an image or link URL and accepts only https with a valid host. */
export function resolveSafeHttpsUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (parsed === null || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

/**
 * Enforces actor isolation matching Flutter's `ProfileOverviewPage`:
 * a profile loaded for another account is never shown.
 */
export function resolveActorScopedProfile(
  profile: ProfileOverviewIdentity | null | undefined,
  actorId: string | null | undefined
): ProfileOverviewIdentity | null {
  if (!profile) return null;
  if (actorId !== undefined && actorId !== null && profile.id !== actorId) {
    return null;
  }
  return profile;
}

export function resolveProfileDisplayName(
  profile: ProfileOverviewIdentity | null,
  fallbackEmail: string | null | undefined,
  fallbackTitle: string
): string {
  const email = profile?.email ?? fallbackEmail ?? null;
  const emailLocal = email ? email.split('@')[0] : null;
  const candidates = [profile?.displayName, profile?.fullName, emailLocal];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim() ?? '';
    if (trimmed.length > 0) return trimmed;
  }
  return fallbackTitle;
}

/** Matches Flutter `profileTrackedDuration`: "45m", "2h", or "1h 5m". */
export function formatProfileTrackedDuration(
  seconds: number,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMinutes = Math.floor(safeSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const rest = totalMinutes % 60;
  if (hours === 0) {
    return formatMessage(
      m.profileDurationMinutes,
      { minutes: totalMinutes },
      locale
    );
  }
  if (rest === 0) {
    return formatMessage(m.profileDurationHours, { hours }, locale);
  }
  return formatMessage(
    m.profileDurationHoursMinutes,
    { hours, minutes: rest },
    locale
  );
}

/** Every figure must round to 0m (< 60 seconds) to collapse Focus Time to one row. */
export function isFocusTimeEmpty(stats: ProfileFocusTimeStats | null): boolean {
  if (!stats) return false;
  return stats.todayTime < 60 && stats.weekTime < 60 && stats.monthTime < 60;
}

export function isCreditsEmpty(credits: ProfileCreditsData | null): boolean {
  if (!credits) return true;
  return (
    credits.remaining === 0 &&
    credits.totalAllocated === 0 &&
    credits.totalUsed === 0 &&
    credits.tier.trim().length === 0
  );
}

export function toValidDate(
  value: string | Date | null | undefined
): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  return parseTimestamp(value);
}

export function formatMediumDate(
  date: Date,
  locale: Locale = 'en',
  timeZone?: string
): string {
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        ...(timeZone ? { timeZone } : {}),
      }).format(date);
    } catch {
      // Fallback below.
    }
  }
  return formatDateKey(toCalendarDate(date, timeZone));
}

export function formatCreditsUsage(
  credits: ProfileCreditsData,
  locale: Locale = 'en',
  timeZone?: string
): string {
  let usedText = String(credits.totalUsed);
  let allocatedText = String(credits.totalAllocated);
  if (typeof Intl !== 'undefined' && typeof Intl.NumberFormat === 'function') {
    try {
      const formatter = new Intl.NumberFormat(locale);
      usedText = formatter.format(credits.totalUsed);
      allocatedText = formatter.format(credits.totalAllocated);
    } catch {
      // Keep decimal string fallback.
    }
  }
  const parts = [`${usedText} / ${allocatedText}`];
  const periodEnd = toValidDate(credits.periodEnd);
  if (periodEnd !== null) {
    parts.push(formatMediumDate(periodEnd, locale, timeZone));
  }
  return parts.join(' · ');
}

export function toCalendarDate(date: Date, timeZone?: string): CalendarDate {
  if (timeZone) {
    const parts = getZonedParts(date, timeZone);
    return { year: parts.year, month: parts.month, day: parts.day };
  }
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  };
}

export function isTimelineItemOpenable(type: string): boolean {
  return OPENABLE_TYPES.has(type);
}

/** Exact Flutter deep-link routes (`profile_timeline_section.dart:298-311`). */
export function resolveTimelineItemRoute(
  item: ProfileTimelineItem
): string | null {
  switch (item.type) {
    case 'task':
      return item.boardId
        ? `/tasks/boards/${encodeURIComponent(item.boardId)}?taskId=${encodeURIComponent(item.id)}`
        : '/tasks/boards';
    case 'transaction':
      return `/finance/transactions?transactionId=${encodeURIComponent(item.id)}`;
    case 'note':
      return `/documents/notes?noteId=${encodeURIComponent(item.id)}`;
    case 'calendar':
      return `/calendar/${encodeURIComponent(item.id)}`;
    default:
      return null;
  }
}

export function getTimelineItemKindLabel(
  type: string,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (type) {
    case 'task':
      return m.profileTimelineKindTask;
    case 'transaction':
      return m.profileTimelineKindTransaction;
    case 'note':
      return m.profileTimelineKindNote;
    case 'calendar':
      return m.profileTimelineKindWorkspaceEvent;
    default:
      return m.profileTimelineTitle;
  }
}

export function getTimelineItemKindIcon(type: string): IconName {
  switch (type) {
    case 'task':
      return 'checkmark-circle-outline';
    case 'transaction':
      return 'wallet-outline';
    case 'note':
      return 'document-text-outline';
    case 'calendar':
      return 'calendar-outline';
    default:
      return 'time-outline';
  }
}

export function getTimelineItemKindTone(type: string): SorbetHueName {
  switch (type) {
    case 'task':
      return 'green';
    case 'transaction':
      return 'orange';
    case 'note':
      return 'purple';
    case 'calendar':
      return 'blue';
    default:
      return 'gray';
  }
}

export function getTimelineSourceLabel(
  source: ProfileTimelineSource,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (source) {
    case 'tasks':
      return m.profileTimelineSourceTasks;
    case 'calendar':
      return m.profileTimelineSourceCalendar;
    case 'finance':
      return m.profileTimelineSourceFinance;
    case 'notes':
      return m.profileTimelineSourceNotes;
  }
}

export function getTrimmedTimelineTitle(
  item: ProfileTimelineItem
): string | null {
  const trimmed = item.title?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function isTimelineFilterActive(filter: ProfileTimelineFilter): boolean {
  return (
    filter.todayOnly || filter.source !== null || filter.query.trim().length > 0
  );
}

export interface TimelineDayGroup {
  readonly dayKey: string;
  readonly day: CalendarDate;
  readonly data: readonly ProfileTimelineItem[];
}

interface ParsedTimelineEntry {
  readonly item: ProfileTimelineItem;
  readonly instant: Date;
  readonly key: string;
}

/**
 * Deduplicates by `${type}:${id}`, sorts newest first with deterministic
 * identity tie-breaking, groups by calendar day, and applies optional filter.
 * Never mutates the input array.
 */
export function groupTimelineItemsByDay(
  items: readonly ProfileTimelineItem[],
  options: {
    readonly filter?: ProfileTimelineFilter;
    readonly now?: Date;
    readonly timeZone?: string;
  } = {}
): readonly TimelineDayGroup[] {
  const deduped = new Map<string, ParsedTimelineEntry>();
  for (const item of items) {
    const instant = toValidDate(item.createdAt);
    if (!instant) continue;
    const key = `${item.type}:${item.id}`;
    deduped.set(key, { item, instant, key });
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => {
    const diff = b.instant.getTime() - a.instant.getTime();
    if (diff !== 0) return diff;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  const today = toCalendarDate(options.now ?? new Date(), options.timeZone);
  const filter = options.filter;
  const targetType = filter?.source
    ? TIMELINE_SOURCE_TO_TYPE[filter.source]
    : null;
  const trimmedQuery = filter?.query.trim() ?? '';

  const groups = new Map<
    string,
    { day: CalendarDate; items: ProfileTimelineItem[] }
  >();
  for (const entry of sorted) {
    const day = toCalendarDate(entry.instant, options.timeZone);
    if (filter) {
      if (filter.todayOnly && compareCalendarDates(day, today) !== 0) continue;
      if (targetType !== null && entry.item.type !== targetType) continue;
      if (
        trimmedQuery.length > 0 &&
        !matchesFoldedSearch(entry.item.title, trimmedQuery)
      ) {
        continue;
      }
    }
    const dayKey = formatDateKey(day);
    const existing = groups.get(dayKey);
    if (existing) {
      existing.items.push(entry.item);
    } else {
      groups.set(dayKey, { day, items: [entry.item] });
    }
  }

  return Array.from(groups.entries()).map(([dayKey, group]) => ({
    dayKey,
    day: group.day,
    data: group.items,
  }));
}

export function formatTimelineDayHeader(
  day: CalendarDate,
  today: CalendarDate,
  locale: Locale = 'en'
): { readonly title: string; readonly date: string | null } {
  const m = getMessages(locale);
  const utcNoon = new Date(
    Date.UTC(day.year, day.month - 1, day.day, 12, 0, 0)
  );
  let formatted = formatDateKey(day);
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      formatted = new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        ...(day.year !== today.year ? { year: 'numeric' } : {}),
        timeZone: 'UTC',
      }).format(utcNoon);
    } catch {
      // Keep ISO date key fallback.
    }
  }
  if (compareCalendarDates(day, today) === 0) {
    return { title: m.profileTimelineToday, date: formatted };
  }
  const yesterday = addCalendarDays(today, -1);
  if (compareCalendarDates(day, yesterday) === 0) {
    return { title: m.profileTimelineYesterday, date: formatted };
  }
  return { title: formatted, date: null };
}

export function formatTimelineClock(
  createdAt: string | Date,
  locale: Locale = 'en',
  options: { readonly timeZone?: string; readonly use24Hour?: boolean } = {}
): string {
  const date = toValidDate(createdAt);
  if (!date) return '';
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
        ...(options.use24Hour !== undefined
          ? { hour12: !options.use24Hour }
          : {}),
        ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      }).format(date);
    } catch {
      // Fallback below.
    }
  }
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

/** Matches Flutter `formatNotificationRelativeTime` used in timeline preview. */
export function formatTimelineRelativeTime(
  createdAt: string | Date,
  now: Date = new Date(),
  locale: Locale = 'en',
  timeZone?: string
): string {
  const date = toValidDate(createdAt);
  if (!date) return '';
  const m = getMessages(locale);
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  if (diffSeconds < 45) {
    return m.notificationsJustNow;
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return formatMessage(
      m.notificationsMinutesAgo,
      { count: diffMinutes },
      locale
    );
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return formatMessage(m.notificationsHoursAgo, { count: diffHours }, locale);
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return formatMessage(m.notificationsDaysAgo, { count: diffDays }, locale);
  }
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        ...(timeZone ? { timeZone } : {}),
      }).format(date);
    } catch {
      // Fallback below.
    }
  }
  return formatDateKey(toCalendarDate(date, timeZone));
}

/**
 * Excludes hidden or non-shared entries so unshared members are never named
 * anywhere in the UI or accessibility labels.
 */
export function filterVisibleSharedMembers(
  members: readonly ProfileSharedActivityMember[]
): readonly ProfileSharedActivityMember[] {
  const seen = new Set<string>();
  const visible: ProfileSharedActivityMember[] = [];
  for (const member of members) {
    if (member.hidden === true || member.isShared === false) continue;
    if (seen.has(member.id)) continue;
    seen.add(member.id);
    visible.push(member);
  }
  return visible;
}

export interface ActivityHeatmapCell {
  readonly dateKey: string;
  readonly seconds: number;
  readonly intensity: number;
  readonly accessibilityLabel: string;
}

/** Builds the read-only 12-week (84-day) heatmap matching Flutter `ProfileActivityChart`. */
export function buildActivityHeatmapDays(
  dailyActivity: readonly ProfileDailyActivity[],
  options: {
    readonly now?: Date;
    readonly timeZone?: string;
    readonly locale?: Locale;
  } = {}
): readonly ActivityHeatmapCell[] {
  const locale = options.locale ?? 'en';
  const m = getMessages(locale);
  const today = toCalendarDate(options.now ?? new Date(), options.timeZone);
  const durationByDay = new Map<string, number>();

  for (const entry of dailyActivity) {
    let cal: CalendarDate | null = null;
    if (typeof entry.date === 'string') {
      const trimmed = entry.date.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        cal = parseDateKey(trimmed);
      }
    }
    if (cal === null) {
      const parsed = toValidDate(entry.date);
      if (parsed) {
        cal = toCalendarDate(parsed, options.timeZone);
      }
    }
    if (!cal) continue;
    const key = formatDateKey(cal);
    const safeDuration =
      Number.isFinite(entry.duration) && entry.duration > 0
        ? entry.duration
        : 0;
    durationByDay.set(key, safeDuration);
  }

  const cells: ActivityHeatmapCell[] = [];
  for (let index = 0; index < 84; index += 1) {
    const day = addCalendarDays(today, -83 + index);
    const dateKey = formatDateKey(day);
    const seconds = durationByDay.get(dateKey) ?? 0;
    const minutes = Math.floor(seconds / 60);
    const intensity =
      seconds <= 0 ? 0 : 0.3 + 0.7 * Math.min(1, Math.max(0, seconds / 14400));
    const utcNoon = new Date(
      Date.UTC(day.year, day.month - 1, day.day, 12, 0, 0)
    );
    const dateLabel = formatMediumDate(utcNoon, locale, 'UTC');
    const minutesLabel = formatMessage(
      m.profileTrackedMinutes,
      { minutes },
      locale
    );
    cells.push({
      dateKey,
      seconds,
      intensity,
      accessibilityLabel: `${dateLabel} · ${minutesLabel}`,
    });
  }
  return cells;
}

export function isActionFailureResult(
  result: ProfileActionResult
): result is { readonly ok: false; readonly message?: string } {
  return (
    result !== undefined &&
    result !== null &&
    typeof result === 'object' &&
    'ok' in result &&
    result.ok === false
  );
}

export function resolveActionFailureMessage(
  error: unknown,
  fallback: string
): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}
