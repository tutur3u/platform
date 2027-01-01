import type { AppId } from '../../shared/apps/list.ts';
import {
  NOTIFICATION_MAX_BATCH,
  NOTIFICATION_PAGE_SIZE,
  type NotificationFilter,
  type NotificationsPage,
} from '../../shared/notifications/calls.ts';
import type { AppUnread } from './unread-source.ts';
import type { MainNotificationRecord } from './website.ts';

const APP_UNREAD_ORDER: readonly AppId[] = ['tasks', 'mail', 'chat', 'track'];

export type CachedPage = {
  readonly filter: NotificationFilter;
  readonly wsId: string | null;
  readonly records: MainNotificationRecord[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly fetchedAt: number;
};

export const pageKey = (
  person: string,
  wsId: string | null,
  filter: NotificationFilter
) => `${person}|${wsId ?? 'all'}|${filter}`;

/** What the page gets of it: the addresses stay in main. */
export const toPage = (cached: CachedPage): NotificationsPage => ({
  filter: cached.filter,
  wsId: cached.wsId,
  items: cached.records.map((rec) => rec.item),
  total: cached.total,
  hasMore: cached.hasMore,
  fetchedAt: cached.fetchedAt,
  isLastLook: false,
});

/**
 * A look reads only the beginning. A longer list stays as it is, with the new
 * total, so that whoever has it on the page goes on from its end.
 */
export function afterLook(
  known: CachedPage | undefined,
  next: CachedPage
): CachedPage {
  const length = known?.records.length ?? 0;
  if (!known || !next.hasMore || length <= NOTIFICATION_PAGE_SIZE) return next;
  return { ...known, total: next.total, hasMore: length < next.total };
}

/** The unread ones of the row that this one leads, up to one batch. */
export function stackUnreadIds(
  records: ReadonlyMap<string, MainNotificationRecord>,
  id: string
): readonly string[] {
  const lead = records.get(id);
  if (!lead) return [];
  const others = [...records.values()].filter(
    (one) =>
      one.id !== id &&
      lead.stackSignature !== null &&
      one.stackSignature === lead.stackSignature
  );
  return [lead, ...others]
    .filter(({ item }) => !item.read)
    .map((one) => one.id)
    .slice(0, NOTIFICATION_MAX_BATCH);
}

export function sameAppUnread(
  a: readonly AppUnread[] | null,
  b: readonly AppUnread[] | null
): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  return a.every(
    (entry, index) =>
      entry.app === b[index]?.app && entry.count === b[index]?.count
  );
}

export function computeUnreadByApp(
  records: readonly MainNotificationRecord[],
  total: number,
  hasMore: boolean
): readonly AppUnread[] | null {
  if (total === 0) return [];
  if (hasMore) return null;
  const unreadRecords = records.filter(({ item }) => !item.read);
  // Only report per-app counts when every unread entry is present in memory.
  if (unreadRecords.length !== total) return null;
  const counts = new Map<AppId, number>();
  for (const { item } of unreadRecords) {
    const app = APP_UNREAD_ORDER.find((id) => id === item.app);
    if (app) counts.set(app, (counts.get(app) ?? 0) + 1);
  }
  return APP_UNREAD_ORDER.flatMap((app) => {
    const count = counts.get(app) ?? 0;
    return count > 0 ? [{ app, count }] : [];
  });
}

/** The page after one notification was marked, or null if it stays the same. */
export function pageAfterOneRead(
  page: CachedPage,
  id: string,
  read: boolean,
  existing: MainNotificationRecord | undefined,
  prevRead: boolean | null
): CachedPage | null {
  let changed = false;
  const nextRecords: MainNotificationRecord[] = [];
  for (const rec of page.records) {
    if (rec.id !== id) {
      nextRecords.push(rec);
      continue;
    }
    changed = true;
    if (page.filter === 'unread' && read) continue;
    nextRecords.push({ ...rec, item: { ...rec.item, read } });
  }
  const matchesPageScope =
    existing !== undefined &&
    (page.wsId === null || page.wsId === existing.wsId);
  if (!changed && page.filter === 'unread' && !read && matchesPageScope) {
    nextRecords.unshift({
      ...existing,
      item: { ...existing.item, read: false },
    });
    changed = true;
  }
  // One that isn't loaded here yet counts all the same. With everything loaded,
  // it is newer than the total, which never held it.
  const isElsewhere =
    !changed && page.hasMore && matchesPageScope && prevRead === false;
  if (!changed && !(page.filter === 'unread' && read && isElsewhere))
    return null;
  const delta =
    page.filter === 'unread' &&
    matchesPageScope &&
    prevRead !== null &&
    prevRead !== read
      ? read
        ? -1
        : 1
      : 0;
  const nextTotal = Math.max(0, page.total + delta);
  return {
    ...page,
    records: nextRecords,
    total: nextTotal,
  };
}

/** The page after everything in the workspace, or everywhere, was marked. */
export function pageAfterAllRead(
  page: CachedPage,
  wsId: string | null,
  now: number
): CachedPage {
  const matchesScope = wsId === null || page.wsId === wsId;
  if (page.filter === 'unread') {
    if (matchesScope) {
      return {
        ...page,
        records: [],
        total: 0,
        hasMore: false,
        fetchedAt: now,
      };
    }
    const kept = page.records.filter((r) => r.wsId !== wsId);
    const removed = page.records.length - kept.length;
    return {
      ...page,
      records: kept,
      total: Math.max(0, page.total - removed),
      fetchedAt: now,
    };
  }
  const nextRecords = page.records.map((r) =>
    wsId === null || r.wsId === wsId
      ? { ...r, item: { ...r.item, read: true } }
      : r
  );
  return { ...page, records: nextRecords, fetchedAt: now };
}
