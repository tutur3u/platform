// Matches apps/mobile/lib/features/notifications/widgets/notification_day_groups.dart, notifications_relative_time.dart, and core/ui/format/app_relative_time.dart

import {
  calendarDayDiff,
  getZonedParts,
  parseTimestamp,
  type CalendarDate,
} from '../shared/zonedTime';
import type {
  AppNotification,
  NotificationDayBucket,
  NotificationDayGroup,
  NotificationGroupLabelKey,
  RelativeTimeData,
} from './types';

export function notificationDayBucketLabelKey(
  bucket: NotificationDayBucket
): NotificationGroupLabelKey {
  switch (bucket) {
    case 'today':
      return 'notificationsGroupToday';
    case 'yesterday':
      return 'notificationsGroupYesterday';
    case 'earlier':
      return 'notificationsGroupEarlier';
    default: {
      const exhaustive: never = bucket;
      return exhaustive;
    }
  }
}

/**
 * Classifies `createdAt` into `today`, `yesterday`, or `earlier` using
 * DST-safe calendar-date subtraction in `timeZone`.
 */
export function notificationDayBucket(
  createdAt: Date | string,
  now: Date,
  timeZone: string
): NotificationDayBucket {
  const ts = createdAt instanceof Date ? createdAt : parseTimestamp(createdAt);
  if (ts === null) return 'earlier';

  const tsParts = getZonedParts(ts, timeZone);
  const nowParts = getZonedParts(now, timeZone);
  const today: CalendarDate = {
    year: nowParts.year,
    month: nowParts.month,
    day: nowParts.day,
  };
  const day: CalendarDate = {
    year: tsParts.year,
    month: tsParts.month,
    day: tsParts.day,
  };

  const days = calendarDayDiff(today, day);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return 'earlier';
}

/**
 * Splits notifications into consecutive runs sharing a day bucket, preserving
 * feed order (an out-of-order item starts a new run rather than reordering).
 */
export function groupNotificationsByDay(
  items: readonly AppNotification[],
  now: Date,
  timeZone: string
): NotificationDayGroup[] {
  const groups: Array<{
    bucket: NotificationDayBucket;
    labelKey: NotificationGroupLabelKey;
    items: AppNotification[];
  }> = [];

  for (const item of items) {
    const bucket = notificationDayBucket(item.createdAt, now, timeZone);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.bucket === bucket) {
      last.items.push(item);
    } else {
      groups.push({
        bucket,
        labelKey: notificationDayBucketLabelKey(bucket),
        items: [item],
      });
    }
  }

  return groups;
}

/**
 * Computes relative age as structured data matching `formatNotificationRelativeTime`:
 * - `< 45s` (including future timestamps): `justNow`
 * - `< 60m`: `minutes` (`Math.trunc(diffMs / 60_000)`)
 * - `< 24h`: `hours` (`Math.trunc(diffMs / 3_600_000)`)
 * - `< 7d`: `days` (`Math.trunc(diffMs / 86_400_000)`)
 * - `>= 7d`: zoned calendar `date`
 */
export function computeRelativeTimeData(
  timestamp: Date | string,
  now: Date,
  timeZone: string
): RelativeTimeData {
  const ts = timestamp instanceof Date ? timestamp : parseTimestamp(timestamp);
  if (ts === null) {
    return { kind: 'justNow', key: 'notificationsJustNow' };
  }

  const diffMs = now.getTime() - ts.getTime();
  const diffSeconds = Math.trunc(diffMs / 1000);
  if (diffSeconds < 45) {
    return { kind: 'justNow', key: 'notificationsJustNow' };
  }

  const diffMinutes = Math.trunc(diffMs / 60_000);
  if (diffMinutes < 60) {
    return {
      kind: 'minutes',
      key: 'notificationsMinutesAgo',
      count: diffMinutes,
    };
  }

  const diffHours = Math.trunc(diffMs / 3_600_000);
  if (diffHours < 24) {
    return {
      kind: 'hours',
      key: 'notificationsHoursAgo',
      count: diffHours,
    };
  }

  const diffDays = Math.trunc(diffMs / 86_400_000);
  if (diffDays < 7) {
    return {
      kind: 'days',
      key: 'notificationsDaysAgo',
      count: diffDays,
    };
  }

  const parts = getZonedParts(ts, timeZone);
  return {
    kind: 'date',
    date: { year: parts.year, month: parts.month, day: parts.day },
  };
}
