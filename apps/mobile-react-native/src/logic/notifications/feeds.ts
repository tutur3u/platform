// Matches apps/mobile/lib/features/notifications/cubit/notifications_cubit.dart, notifications_state.dart, widgets/notifications_filter_bar.dart, data/models/app_notification.dart

import type {
  AppNotification,
  NotificationFeedState,
  NotificationFilterLabelKey,
  NotificationsPage,
  NotificationsTab,
} from './types';

export const DEFAULT_NOTIFICATIONS_TAB: NotificationsTab = 'inbox';
export const DEFAULT_NOTIFICATIONS_PAGE_SIZE = 20;

export const NOTIFICATIONS_FILTER_ORDER: readonly NotificationsTab[] = [
  'inbox',
  'all',
  'archive',
];

export function notificationFilterLabelKey(
  tab: NotificationsTab
): NotificationFilterLabelKey {
  switch (tab) {
    case 'inbox':
      return 'notificationsFilterUnread';
    case 'all':
      return 'notificationsFilterAll';
    case 'archive':
      return 'notificationsFilterRead';
    default: {
      const exhaustive: never = tab;
      return exhaustive;
    }
  }
}

export function isNotificationUnread(notification: AppNotification): boolean {
  return notification.readAt === null;
}

/** Resolves effective notification workspace ID from `data.workspace_id`, `data.ws_id`, or top-level `wsId`. */
export function resolveNotificationWorkspaceId(
  notification: AppNotification
): string | null {
  const fromDataWs = notification.data['workspace_id'];
  if (typeof fromDataWs === 'string' && fromDataWs.trim().length > 0) {
    return fromDataWs.trim();
  }
  const fromDataWsId = notification.data['ws_id'];
  if (typeof fromDataWsId === 'string' && fromDataWsId.trim().length > 0) {
    return fromDataWsId.trim();
  }
  return notification.wsId;
}

/** Personal workspaces omit `wsId` (showing all notifications); team workspaces scope by `workspace.id`. */
export function resolveNotificationsScopeWorkspaceId(
  workspace: { readonly id: string; readonly personal: boolean } | null
): string | null {
  if (workspace === null || workspace.personal) return null;
  return workspace.id;
}

export function shouldShowMarkAllRead(unreadCount: number): boolean {
  return unreadCount > 0;
}

export function filterNotifications(
  items: readonly AppNotification[],
  tab: NotificationsTab,
  scopeWorkspaceId: string | null = null
): AppNotification[] {
  return items.filter((item) => {
    if (
      scopeWorkspaceId !== null &&
      resolveNotificationWorkspaceId(item) !== scopeWorkspaceId
    ) {
      return false;
    }
    switch (tab) {
      case 'all':
        return true;
      case 'inbox':
        return item.readAt === null;
      case 'archive':
        return item.readAt !== null;
      default: {
        const exhaustive: never = tab;
        return exhaustive;
      }
    }
  });
}

export function countUnreadNotifications(
  items: readonly AppNotification[],
  scopeWorkspaceId: string | null = null
): number {
  return filterNotifications(items, 'inbox', scopeWorkspaceId).length;
}

/** Removes duplicate notification IDs while keeping the first occurrence order. */
export function dedupeNotifications(
  items: readonly AppNotification[]
): AppNotification[] {
  const seen = new Set<string>();
  const result: AppNotification[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export function createInitialNotificationFeedState(
  pageSize = DEFAULT_NOTIFICATIONS_PAGE_SIZE
): NotificationFeedState {
  return {
    status: 'initial',
    items: [],
    totalCount: 0,
    pageSize,
    isLoadingMore: false,
    hasSnapshot: false,
    isOffline: false,
    error: null,
  };
}

export function feedHasLoadedOnce(feed: NotificationFeedState): boolean {
  return feed.hasSnapshot || feed.status === 'loaded' || feed.items.length > 0;
}

export function feedHasMore(feed: NotificationFeedState): boolean {
  return feed.items.length < feed.totalCount;
}

export function canLoadMoreNotifications(feed: NotificationFeedState): boolean {
  return (
    feedHasLoadedOnce(feed) &&
    feedHasMore(feed) &&
    !feed.isLoadingMore &&
    feed.status !== 'loading'
  );
}

/** Computes next offset for server pagination (`feed.items.length`). */
export function nextNotificationsOffset(feed: NotificationFeedState): number {
  return feed.items.length;
}

/** Merges a freshly fetched page into feed state, deduplicating on load-more appends. */
export function mergeNotificationsPage(
  current: NotificationFeedState,
  page: NotificationsPage,
  mode: 'replace' | 'append'
): NotificationFeedState {
  const items =
    mode === 'append'
      ? dedupeNotifications([...current.items, ...page.notifications])
      : dedupeNotifications(page.notifications);
  return {
    status: 'loaded',
    items,
    totalCount: page.count,
    pageSize: page.limit,
    isLoadingMore: false,
    hasSnapshot: true,
    isOffline: false,
    error: null,
  };
}

export interface NotificationFeedsBundle {
  readonly all: NotificationFeedState;
  readonly inbox: NotificationFeedState;
  readonly archive: NotificationFeedState;
  readonly unreadCount: number;
}

/**
 * Applies an optimistic single-notification read/unread update across all
 * loaded feeds and adjusts `unreadCount` without dropping below 0.
 */
export function applyOptimisticNotificationRead(
  state: NotificationFeedsBundle,
  notificationId: string,
  read: boolean,
  now: Date
): NotificationFeedsBundle {
  const readAtIso = read ? now.toISOString() : null;
  const patchFeed = (feed: NotificationFeedState): NotificationFeedState => {
    const idx = feed.items.findIndex(
      (item) =>
        item.id === notificationId && isNotificationUnread(item) === read
    );
    if (idx < 0) return feed;
    const nextItems = [...feed.items];
    const target = nextItems[idx];
    if (target === undefined) return feed;
    nextItems[idx] = { ...target, readAt: readAtIso };
    return { ...feed, items: nextItems };
  };

  const allLoaded = [
    ...state.all.items,
    ...state.inbox.items,
    ...state.archive.items,
  ];
  const source = allLoaded.find((item) => item.id === notificationId);
  const delta =
    source === undefined || isNotificationUnread(source) !== read
      ? 0
      : read
        ? -1
        : 1;

  return {
    all: patchFeed(state.all),
    inbox: patchFeed(state.inbox),
    archive: patchFeed(state.archive),
    unreadCount: Math.max(0, state.unreadCount + delta),
  };
}
