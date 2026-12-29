// Matches apps/mobile/lib/data/models/app_notification.dart, features/notifications/cubit/notifications_state.dart, widgets/notification_day_groups.dart

import type { CalendarDate } from '../shared/zonedTime';

export type NotificationsTab = 'all' | 'inbox' | 'archive';

export type NotificationFeedStatus = 'initial' | 'loading' | 'loaded' | 'error';

export type NotificationDayBucket = 'today' | 'yesterday' | 'earlier';

export type NotificationGroupLabelKey =
  | 'notificationsGroupToday'
  | 'notificationsGroupYesterday'
  | 'notificationsGroupEarlier';

export type NotificationFilterLabelKey =
  | 'notificationsFilterUnread'
  | 'notificationsFilterAll'
  | 'notificationsFilterRead';

export interface NotificationActor {
  readonly id: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

export interface AppNotification {
  readonly id: string;
  readonly wsId: string | null;
  readonly userId: string;
  readonly type: string;
  readonly title: string;
  readonly description: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly readAt: string | null;
  readonly createdAt: string;
  readonly createdBy: string | null;
  readonly actor: NotificationActor | null;
}

export interface NotificationsPage {
  readonly notifications: readonly AppNotification[];
  readonly count: number;
  readonly limit: number;
  readonly offset: number;
}

export interface NotificationDayGroup {
  readonly bucket: NotificationDayBucket;
  readonly labelKey: NotificationGroupLabelKey;
  readonly items: readonly AppNotification[];
}

export interface NotificationFeedState {
  readonly status: NotificationFeedStatus;
  readonly items: readonly AppNotification[];
  readonly totalCount: number;
  readonly pageSize: number;
  readonly isLoadingMore: boolean;
  readonly hasSnapshot: boolean;
  readonly isOffline: boolean;
  readonly error: string | null;
}

export type RelativeTimeData =
  | { readonly kind: 'justNow'; readonly key: 'notificationsJustNow' }
  | {
      readonly kind: 'minutes';
      readonly key: 'notificationsMinutesAgo';
      readonly count: number;
    }
  | {
      readonly kind: 'hours';
      readonly key: 'notificationsHoursAgo';
      readonly count: number;
    }
  | {
      readonly kind: 'days';
      readonly key: 'notificationsDaysAgo';
      readonly count: number;
    }
  | { readonly kind: 'date'; readonly date: CalendarDate };
