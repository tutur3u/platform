import type {
  NotificationFilter,
  NotificationItem,
} from '../../shared/notifications/calls.ts';
import type { ReadMarks } from './read-marks.ts';
import type { MainNotificationRecord } from './website.ts';

/**
 * What an answer of the website means once it is held against what was marked
 * here just before: it may still be the state from before that.
 */
export function readListAnswer(
  {
    records: given,
    total: rawTotal,
    ...query
  }: {
    records: readonly MainNotificationRecord[];
    total: number;
    wsId: string | null;
    filter: NotificationFilter;
    offset: number;
  },
  marks: ReadMarks,
  now: number
): {
  /** Every one of the answer, also those that have been read by now. */
  all: MainNotificationRecord[];
  records: MainNotificationRecord[];
  total: number;
  hasMore: boolean;
} {
  const { wsId, filter, offset } = query;
  marks.prune(now);

  let suppressedUnread = 0;
  const all: MainNotificationRecord[] = [];
  const records: MainNotificationRecord[] = [];
  for (const record of given) {
    const effectiveRead = marks.effectiveRead(record, now);
    const item: NotificationItem =
      effectiveRead === record.item.read
        ? record.item
        : { ...record.item, read: effectiveRead };
    const next: MainNotificationRecord = { ...record, item };
    all.push(next);
    if (filter === 'unread' && next.item.read) suppressedUnread += 1;
    else records.push(next);
  }

  const markedAt = marks.markedAtFor(wsId, now);
  // The website answered with the state from before everything was marked.
  const isStale =
    filter === 'unread' && markedAt !== null && suppressedUnread > 0;
  let total = rawTotal;
  if (isStale)
    // Only what is newer than that counts.
    total = records.filter(
      ({ item }) => Date.parse(item.createdAt) > markedAt
    ).length;
  else if (filter === 'unread')
    total = Math.max(records.length, rawTotal - suppressedUnread);
  const hasMore = !isStale && offset + given.length < total;
  return { all, records, total, hasMore };
}
