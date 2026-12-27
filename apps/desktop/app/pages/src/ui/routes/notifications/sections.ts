import type {
  NotificationApp,
  NotificationItem,
} from '../../../../../src/shared/notifications/calls';
import type { MessageKey } from '../../i18n/en';

export type NotificationGroupBy = 'time' | 'app';

export type TimeSectionKey = 'needsAction' | 'today' | 'yesterday' | 'earlier';
export type AppSectionKey = 'needsAction' | NotificationApp;
export type NotificationSectionKey = TimeSectionKey | AppSectionKey;

/** One visible row: the newest item plus stacked older events on the same entity. */
export type NotificationRow = {
  readonly key: string;
  readonly lead: NotificationItem;
  readonly extraCount: number;
  /** Ids toggled by this row's read/unread action (empty for last-look rows). */
  readonly ids: readonly string[];
  readonly unreadIds: readonly string[];
  readonly unread: boolean;
};

export type NotificationSection<K extends string = NotificationSectionKey> = {
  readonly key: K;
  readonly rows: readonly NotificationRow[];
};

const TIME_ORDER: readonly TimeSectionKey[] = [
  'needsAction',
  'today',
  'yesterday',
  'earlier',
];

const APP_ORDER: readonly AppSectionKey[] = [
  'needsAction',
  'tasks',
  'mail',
  'chat',
  'track',
  'workspaces',
  'account',
];

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

function timeSectionOf(
  item: NotificationItem,
  todayStart: number
): TimeSectionKey {
  if (item.needsAction) return 'needsAction';
  const parsed = Date.parse(item.createdAt);
  if (Number.isNaN(parsed)) return 'earlier';
  const day = startOfDay(new Date(parsed));
  if (day >= todayStart) return 'today';
  if (day >= todayStart - 86_400_000) return 'yesterday';
  return 'earlier';
}

function groupInto<K extends string>(
  items: readonly NotificationItem[],
  order: readonly K[],
  sectionOf: (item: NotificationItem) => K
): NotificationSection<K>[] {
  const buckets = new Map<K, NotificationRow[]>();
  const stacks = new Map<
    string,
    {
      lead: NotificationItem;
      ids: string[];
      unreadIds: string[];
      extraCount: number;
      unread: boolean;
    }
  >();

  for (const [index, item] of items.entries()) {
    const section = sectionOf(item);
    const itemId = item.id;
    const stackId =
      itemId !== null && item.groupKey !== null
        ? `${section}|${item.groupKey}`
        : null;
    if (stackId && itemId !== null) {
      const existing = stacks.get(stackId);
      if (existing) {
        existing.extraCount += 1;
        existing.ids.push(itemId);
        if (!item.read) {
          existing.unreadIds.push(itemId);
          existing.unread = true;
        }
        continue;
      }
      const entry = {
        lead: item,
        ids: [itemId],
        unreadIds: item.read ? [] : [itemId],
        extraCount: 0,
        unread: !item.read,
      };
      stacks.set(stackId, entry);
      const list = buckets.get(section) ?? [];
      list.push({
        key: itemId,
        get lead() {
          return entry.lead;
        },
        get extraCount() {
          return entry.extraCount;
        },
        get ids() {
          return entry.ids;
        },
        get unreadIds() {
          return entry.unreadIds;
        },
        get unread() {
          return entry.unread;
        },
      });
      buckets.set(section, list);
      continue;
    }

    const list = buckets.get(section) ?? [];
    list.push({
      key: itemId ?? `last-look-${index}-${item.type}-${item.createdAt}`,
      lead: item,
      extraCount: 0,
      ids: itemId !== null ? [itemId] : [],
      unreadIds: itemId !== null && !item.read ? [itemId] : [],
      unread: !item.read,
    });
    buckets.set(section, list);
  }

  return order.flatMap((key) => {
    const rows = buckets.get(key);
    return rows?.length ? [{ key, rows }] : [];
  });
}

/** Groups items into Needs action, Today, Yesterday and Earlier. */
export function groupNotificationsByTime(
  items: readonly NotificationItem[],
  now: Date = new Date()
): NotificationSection<TimeSectionKey>[] {
  const todayStart = startOfDay(now);
  return groupInto(items, TIME_ORDER, (item) =>
    timeSectionOf(item, todayStart)
  );
}

/** Groups items into Needs action first, then one section per app. */
export function groupNotificationsByApp(
  items: readonly NotificationItem[]
): NotificationSection<AppSectionKey>[] {
  return groupInto(items, APP_ORDER, (item) =>
    item.needsAction ? 'needsAction' : item.app
  );
}

/** Fallback title key when a cached last-look row carries no text (e.g. mail). */
export function fallbackTitleKey(type: string): MessageKey {
  if (type.startsWith('mail_')) return 'notifications.kind.mail';
  if (type.startsWith('chat_')) return 'notifications.kind.chat';
  if (type.startsWith('task_') || type === 'deadline_reminder')
    return 'notifications.kind.task';
  if (type.startsWith('time_tracking_')) return 'notifications.kind.track';
  if (type === 'workspace_invite') return 'notifications.kind.invite';
  return 'notifications.kind.default';
}

export function formatNotificationTime(
  iso: string,
  language: 'en' | 'vi',
  t: (key: MessageKey, values?: Record<string, string | number>) => string,
  now: Date = new Date()
): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const diffMs = Math.max(0, now.getTime() - at);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return t('notifications.time.justNow');
  if (mins < 60) return t('notifications.time.minutes', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('notifications.time.hours', { count: hours });
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
  }).format(new Date(at));
}

export function formatAsOfTime(
  epochMs: number,
  language: 'en' | 'vi',
  now: Date = new Date()
): string {
  const date = new Date(epochMs);
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  const sameDay = startOfDay(date) === startOfDay(now);
  return new Intl.DateTimeFormat(
    locale,
    sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
  ).format(date);
}
