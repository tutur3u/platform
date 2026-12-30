import { getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import {
  addCalendarDays,
  compareCalendarDates,
  formatDateKey,
  getZonedParts,
  zonedDateTimeUtcMs,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import { toBlockedIdSet } from './peopleSafety';
import type {
  ChatThreadConversation,
  ChatThreadMessage,
  ChatThreadRow,
} from './threadTypes';

/** Messages from one sender within 5 minutes share a visual group (Flutter `chatGroupGap`). */
export const CHAT_GROUP_GAP_MS = 5 * 60 * 1000;

export function resolveSafeTimeZone(timeZone?: string | null): string {
  const candidate = timeZone?.trim();
  if (candidate && candidate.length > 0) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    } catch {
      // Fall through to device or UTC zone if an unknown IANA zone is supplied.
    }
  }
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && resolved.length > 0) return resolved;
  } catch {
    // Fallback below.
  }
  return 'UTC';
}

/**
 * Formats a calendar day separator label in the viewer's own time zone,
 * matching Flutter `chatDayLabel`: Today, Yesterday, weekday+month+day in the
 * same year, or full weekday+month+day+year in other years.
 */
export function formatChatDayLabel(
  day: CalendarDate,
  options: {
    readonly timeZone: string;
    readonly locale?: Locale;
    readonly now?: Date;
  }
): string {
  const locale = options.locale ?? 'en';
  const m = getMessages(locale);
  const tz = resolveSafeTimeZone(options.timeZone);
  const nowDate = options.now ?? new Date();
  const todayParts = getZonedParts(nowDate, tz);
  const today: CalendarDate = {
    year: todayParts.year,
    month: todayParts.month,
    day: todayParts.day,
  };

  if (compareCalendarDates(day, today) === 0) {
    return m.chatToday;
  }
  const yesterday = addCalendarDays(today, -1);
  if (compareCalendarDates(day, yesterday) === 0) {
    return m.chatYesterday;
  }

  // Resolve local noon in the viewer's zone so DST midnight transitions never shift the formatted date.
  const noonUtcMs = zonedDateTimeUtcMs(
    day.year,
    day.month,
    day.day,
    12,
    0,
    0,
    tz
  );
  const sameYear = day.year === today.year;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' }),
    }).format(new Date(noonUtcMs));
  } catch {
    return formatDateKey(day);
  }
}

/**
 * Formats a message timestamp into clock time in the viewer's own time zone.
 */
export function formatChatClockTime(
  timestamp: string | Date | null | undefined,
  options: {
    readonly timeZone: string;
    readonly locale?: Locale;
    readonly use24Hour?: boolean;
  }
): string {
  const date =
    timestamp instanceof Date ? timestamp : parseTimestamp(timestamp);
  if (!date) return '';
  const tz = resolveSafeTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      ...(options.use24Hour !== undefined
        ? { hour12: !options.use24Hour }
        : {}),
    }).format(date);
  } catch {
    const parts = getZonedParts(date, tz);
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  }
}

/**
 * Returns the viewer's server `lastReadAt` cursor from the conversation members,
 * matching Flutter `chatLastReadAt`.
 */
export function resolveViewerLastReadAt(
  conversation: Pick<ChatThreadConversation, 'members'> | null | undefined,
  currentUserId: string | null | undefined
): string | null {
  if (!conversation || !currentUserId) return null;
  for (const member of conversation.members) {
    if (member.userId === currentUserId) {
      return member.lastReadAt ?? null;
    }
  }
  return null;
}

function senderKeyOf(message: ChatThreadMessage): string | null {
  const kind = message.kind ?? 'user';
  if (kind === 'system') return null;
  if (kind === 'assistant') return `assistant:${message.senderId ?? ''}`;
  return message.senderId ?? (message.mine ? '__self__' : null);
}

function zonedDayOf(date: Date, timeZone: string): CalendarDate {
  const parts = getZonedParts(date, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

/**
 * Builds chronological thread rows (day dividers, unread divider, grouped
 * messages, and optional streaming assistant row), matching Flutter
 * `buildChatThreadItems` while using the viewer's own IANA time zone via
 * `src/logic/shared/zonedTime.ts`.
 */
export function buildChatThreadRows(
  chronologicalMessages: readonly ChatThreadMessage[],
  options: {
    readonly currentUserId?: string | null;
    readonly lastReadAt?: string | null;
    readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
    readonly timeZone?: string | null;
    readonly locale?: Locale;
    readonly now?: Date;
    readonly streamingAssistantText?: string | null;
    readonly streamingSenderName?: string;
  }
): ChatThreadRow[] {
  const tz = resolveSafeTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  const now = options.now ?? new Date();
  const currentUserId = options.currentUserId ?? null;
  const lastReadDate = parseTimestamp(options.lastReadAt);
  const blockedSet = toBlockedIdSet(options.blockedUserIds);

  const visibleMessages = chronologicalMessages.filter(
    (msg) => !(msg.senderId && blockedSet.has(msg.senderId))
  );

  interface StagedRow {
    readonly message: ChatThreadMessage;
    readonly createdAtDate: Date | null;
    readonly day: CalendarDate | null;
    readonly isMine: boolean;
    readonly startsGroup: boolean;
    readonly unreadBefore: boolean;
  }

  let previousDay: CalendarDate | null = null;
  let unreadPlaced = lastReadDate === null;
  let previous: ChatThreadMessage | null = null;
  let previousAt: Date | null = null;
  const staged: StagedRow[] = [];

  for (const message of visibleMessages) {
    const at = parseTimestamp(message.createdAt);
    const day: CalendarDate | null = at ? zonedDayOf(at, tz) : previousDay;
    const newDay =
      day !== null &&
      (previousDay === null || compareCalendarDates(day, previousDay) !== 0);
    const isMine =
      currentUserId !== null &&
      message.senderId !== undefined &&
      message.senderId !== null
        ? message.senderId === currentUserId
        : message.mine;

    let unreadBefore = false;
    if (
      !unreadPlaced &&
      !isMine &&
      (message.kind ?? 'user') !== 'system' &&
      at !== null &&
      lastReadDate !== null &&
      at.getTime() > lastReadDate.getTime() &&
      previous !== null
    ) {
      unreadBefore = true;
      unreadPlaced = true;
    }

    const key = senderKeyOf(message);
    const prevKey = previous ? senderKeyOf(previous) : null;
    const prevDeleted =
      previous !== null &&
      (Boolean(previous.deleted) || previous.deletedAt != null);
    const withinGap =
      at === null ||
      previousAt === null ||
      (at.getTime() >= previousAt.getTime() &&
        at.getTime() - previousAt.getTime() <= CHAT_GROUP_GAP_MS);

    const continues =
      previous !== null &&
      !newDay &&
      !unreadBefore &&
      key !== null &&
      key === prevKey &&
      !prevDeleted &&
      withinGap;

    staged.push({
      message,
      createdAtDate: at,
      day,
      isMine,
      startsGroup: !continues,
      unreadBefore,
    });

    if (day !== null) previousDay = day;
    previous = message;
    previousAt = at;
  }

  const rows: ChatThreadRow[] = [];
  let shownDay: CalendarDate | null = null;

  for (let index = 0; index < staged.length; index += 1) {
    const entry = staged[index];
    if (!entry) continue;

    if (entry.createdAtDate !== null && entry.day !== null) {
      if (
        shownDay === null ||
        compareCalendarDates(entry.day, shownDay) !== 0
      ) {
        const key = formatDateKey(entry.day);
        rows.push({
          kind: 'day',
          id: `day-${key}`,
          day: entry.day,
          label: formatChatDayLabel(entry.day, { timeZone: tz, locale, now }),
        });
        shownDay = entry.day;
      }
    }

    if (entry.unreadBefore) {
      rows.push({ kind: 'unread', id: 'unread-divider' });
    }

    const next = staged[index + 1];
    rows.push({
      kind: 'message',
      id: entry.message.id,
      message: entry.message,
      isMine: entry.isMine,
      startsGroup: entry.startsGroup,
      endsGroup: next === undefined || next.startsGroup,
    });
  }

  const streaming = options.streamingAssistantText ?? '';
  if (streaming.length > 0) {
    const streamingDay = zonedDayOf(now, tz);
    if (
      shownDay === null ||
      compareCalendarDates(streamingDay, shownDay) !== 0
    ) {
      const key = formatDateKey(streamingDay);
      rows.push({
        kind: 'day',
        id: `day-${key}`,
        day: streamingDay,
        label: formatChatDayLabel(streamingDay, { timeZone: tz, locale, now }),
      });
    }
    rows.push({
      kind: 'streaming',
      id: 'streaming-assistant',
      content: streaming,
      senderName: options.streamingSenderName?.trim() || 'Mira',
    });
  }

  return rows;
}

/** Reverses chronological thread rows for React Native `FlatList inverted`. */
export function toInvertedThreadRows(
  chronologicalRows: readonly ChatThreadRow[]
): ChatThreadRow[] {
  return [...chronologicalRows].reverse();
}
