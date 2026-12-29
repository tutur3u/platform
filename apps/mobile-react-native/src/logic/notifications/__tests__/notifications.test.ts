import {
  buildInviteActionMetadataBody,
  buildMarkAllNotificationsReadBody,
  buildMarkNotificationReadBody,
  buildNotificationsQueryParams,
  parseNotification,
  parseNotificationsPage,
} from '../codec';
import {
  applyOptimisticNotificationRead,
  canLoadMoreNotifications,
  countUnreadNotifications,
  createInitialNotificationFeedState,
  DEFAULT_NOTIFICATIONS_TAB,
  filterNotifications,
  mergeNotificationsPage,
  nextNotificationsOffset,
  NOTIFICATIONS_FILTER_ORDER,
  resolveNotificationsScopeWorkspaceId,
  shouldShowMarkAllRead,
} from '../feeds';
import {
  computeRelativeTimeData,
  groupNotificationsByDay,
  notificationDayBucket,
} from '../grouping';
import type { AppNotification } from '../types';

function makeNotif(
  overrides: Partial<AppNotification> & { id: string; createdAt: string }
): AppNotification {
  return {
    wsId: 'ws-team',
    userId: 'u1',
    type: 'task_assigned',
    title: 'Nhiệm vụ mới',
    description: null,
    data: {},
    entityType: 'task',
    entityId: 't1',
    readAt: null,
    createdBy: 'u2',
    actor: null,
    ...overrides,
  };
}

describe('notifications/grouping & relative time', () => {
  test('groups notifications into Today, Yesterday, and Earlier across spring-forward DST and preserves out-of-order runs', () => {
    // 2026-03-09 09:00 EDT = 2026-03-09T13:00:00Z (day after US spring-forward DST!)
    const now = new Date('2026-03-09T13:00:00.000Z');
    const todayItem = makeNotif({
      id: 'n1',
      // 2026-03-09 00:15 EDT = 04:15Z
      createdAt: '2026-03-09T04:15:00.000Z',
    });
    const yesterdayItem = makeNotif({
      id: 'n2',
      // 2026-03-08 23:30 EDT = 2026-03-09T03:30:00Z (< 10h elapsed, but calendar yesterday!)
      createdAt: '2026-03-09T03:30:00.000Z',
    });
    const earlierItem = makeNotif({
      id: 'n3',
      // 2026-03-07 22:00 EST = 2026-03-08T03:00:00Z
      createdAt: '2026-03-08T03:00:00.000Z',
    });
    const outOfOrderToday = makeNotif({
      id: 'n4',
      createdAt: '2026-03-09T12:00:00.000Z',
    });

    expect(
      notificationDayBucket(todayItem.createdAt, now, 'America/New_York')
    ).toBe('today');
    expect(
      notificationDayBucket(yesterdayItem.createdAt, now, 'America/New_York')
    ).toBe('yesterday');
    expect(
      notificationDayBucket(earlierItem.createdAt, now, 'America/New_York')
    ).toBe('earlier');

    const groups = groupNotificationsByDay(
      [todayItem, yesterdayItem, earlierItem, outOfOrderToday],
      now,
      'America/New_York'
    );
    expect(
      groups.map((g) => ({
        bucket: g.bucket,
        labelKey: g.labelKey,
        ids: g.items.map((i) => i.id),
      }))
    ).toEqual([
      { bucket: 'today', labelKey: 'notificationsGroupToday', ids: ['n1'] },
      {
        bucket: 'yesterday',
        labelKey: 'notificationsGroupYesterday',
        ids: ['n2'],
      },
      { bucket: 'earlier', labelKey: 'notificationsGroupEarlier', ids: ['n3'] },
      { bucket: 'today', labelKey: 'notificationsGroupToday', ids: ['n4'] },
    ]);
  });

  test('computes relative time as structured data across all threshold boundaries and negative timezone', () => {
    const now = new Date('2026-12-25T12:00:00.000Z');

    // Future timestamp and < 45s -> justNow
    expect(
      computeRelativeTimeData('2026-12-25T12:01:00.000Z', now, 'UTC')
    ).toEqual({
      kind: 'justNow',
      key: 'notificationsJustNow',
    });
    expect(
      computeRelativeTimeData('2026-12-25T11:59:16.000Z', now, 'UTC')
    ).toEqual({
      kind: 'justNow',
      key: 'notificationsJustNow',
    });
    // Exactly 45s -> minutes(0) matching Dart's `inSeconds < 45` then `inMinutes`
    expect(
      computeRelativeTimeData('2026-12-25T11:59:15.000Z', now, 'UTC')
    ).toEqual({
      kind: 'minutes',
      key: 'notificationsMinutesAgo',
      count: 0,
    });
    // 59m59s -> minutes(59)
    expect(
      computeRelativeTimeData('2026-12-25T11:00:01.000Z', now, 'UTC')
    ).toEqual({
      kind: 'minutes',
      key: 'notificationsMinutesAgo',
      count: 59,
    });
    // 60m -> hours(1)
    expect(
      computeRelativeTimeData('2026-12-25T11:00:00.000Z', now, 'UTC')
    ).toEqual({
      kind: 'hours',
      key: 'notificationsHoursAgo',
      count: 1,
    });
    // 6 days -> days(6)
    expect(
      computeRelativeTimeData('2026-12-19T12:00:00.000Z', now, 'UTC')
    ).toEqual({
      kind: 'days',
      key: 'notificationsDaysAgo',
      count: 6,
    });
    // >= 7 days -> zoned CalendarDate (2026-12-18T02:00Z = 2026-12-17 in Pacific/Honolulu UTC-10)
    expect(
      computeRelativeTimeData(
        '2026-12-18T02:00:00.000Z',
        now,
        'Pacific/Honolulu'
      )
    ).toEqual({
      kind: 'date',
      date: { year: 2026, month: 12, day: 17 },
    });
  });
});

describe('notifications/feeds, unread counts, paging & codec', () => {
  test('enforces default Unread tab, segment order, workspace scoping, filters, and optimistic read rollback', () => {
    expect(DEFAULT_NOTIFICATIONS_TAB).toBe('inbox');
    expect(NOTIFICATIONS_FILTER_ORDER).toEqual(['inbox', 'all', 'archive']);
    expect(shouldShowMarkAllRead(0)).toBe(false);
    expect(shouldShowMarkAllRead(3)).toBe(true);
    expect(
      resolveNotificationsScopeWorkspaceId({ id: 'ws-p', personal: true })
    ).toBeNull();
    expect(
      resolveNotificationsScopeWorkspaceId({ id: 'ws-t', personal: false })
    ).toBe('ws-t');

    const n1 = makeNotif({
      id: 'n1',
      wsId: 'ws-t',
      readAt: null,
      createdAt: '2026-12-25T10:00:00.000Z',
    });
    const n2 = makeNotif({
      id: 'n2',
      wsId: 'ws-t',
      readAt: '2026-12-25T11:00:00.000Z',
      createdAt: '2026-12-25T09:00:00.000Z',
    });
    const n3 = makeNotif({
      id: 'n3',
      wsId: 'ws-other',
      readAt: null,
      createdAt: '2026-12-25T08:00:00.000Z',
    });

    expect(
      filterNotifications([n1, n2, n3], 'inbox', 'ws-t').map((n) => n.id)
    ).toEqual(['n1']);
    expect(
      filterNotifications([n1, n2, n3], 'archive', 'ws-t').map((n) => n.id)
    ).toEqual(['n2']);
    expect(countUnreadNotifications([n1, n2, n3], null)).toBe(2);
    expect(countUnreadNotifications([n1, n2, n3], 'ws-t')).toBe(1);

    // Optimistic mark read & clamp at 0
    const initial = createInitialNotificationFeedState(20);
    const loadedInbox = mergeNotificationsPage(
      initial,
      { notifications: [n1], count: 1, limit: 20, offset: 0 },
      'replace'
    );
    const afterRead = applyOptimisticNotificationRead(
      {
        all: loadedInbox,
        inbox: loadedInbox,
        archive: initial,
        unreadCount: 1,
      },
      'n1',
      true,
      new Date('2026-12-25T12:00:00.000Z')
    );
    expect(afterRead.unreadCount).toBe(0);
    expect(afterRead.inbox.items[0]?.readAt).toBe('2026-12-25T12:00:00.000Z');

    // Marking already-read again does not decrement below 0
    const afterDoubleRead = applyOptimisticNotificationRead(
      afterRead,
      'n1',
      true,
      new Date('2026-12-25T12:01:00.000Z')
    );
    expect(afterDoubleRead.unreadCount).toBe(0);
  });

  test('paginates with offset, deduplicates overlapping pages, and builds exact API params/bodies', () => {
    const n1 = makeNotif({ id: 'n1', createdAt: '2026-12-25T10:00:00.000Z' });
    const n2 = makeNotif({ id: 'n2', createdAt: '2026-12-25T09:00:00.000Z' });
    const n3 = makeNotif({ id: 'n3', createdAt: '2026-12-25T08:00:00.000Z' });

    const page1 = mergeNotificationsPage(
      createInitialNotificationFeedState(2),
      { notifications: [n1, n2], count: 3, limit: 2, offset: 0 },
      'replace'
    );
    expect(canLoadMoreNotifications(page1)).toBe(true);
    expect(nextNotificationsOffset(page1)).toBe(2);

    // Page 2 overlaps with n2 -> deduplicated cleanly
    const page2 = mergeNotificationsPage(
      page1,
      { notifications: [n2, n3], count: 3, limit: 2, offset: 2 },
      'append'
    );
    expect(page2.items.map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
    expect(canLoadMoreNotifications(page2)).toBe(false);

    expect(
      buildNotificationsQueryParams({
        tab: 'inbox',
        wsId: null,
        limit: 20,
        offset: 0,
      })
    ).toEqual({
      limit: '20',
      offset: '0',
      unreadOnly: 'true',
      readOnly: 'false',
    });
    expect(
      buildNotificationsQueryParams({
        tab: 'archive',
        wsId: 'ws-team',
        limit: 20,
        offset: 20,
      })
    ).toEqual({
      limit: '20',
      offset: '20',
      unreadOnly: 'false',
      readOnly: 'true',
      wsId: 'ws-team',
    });

    expect(buildMarkNotificationReadBody(true)).toEqual({ read: true });
    expect(buildMarkAllNotificationsReadBody(null)).toEqual({
      action: 'mark_all_read',
    });
    expect(buildMarkAllNotificationsReadBody('ws-team')).toEqual({
      action: 'mark_all_read',
      wsId: 'ws-team',
    });
    expect(
      buildInviteActionMetadataBody(
        'accepted',
        new Date('2026-12-25T12:00:00.000Z')
      )
    ).toEqual({
      action_taken: 'accepted',
      action_timestamp: '2026-12-25T12:00:00.000Z',
    });

    const parsed = parseNotificationsPage({
      notifications: [
        {
          id: 'n-parse',
          ws_id: 'ws-1',
          user_id: 'u1',
          type: 'workspace_invite',
          title: 'Lời mời',
          data: { workspace_id: 'ws-2' },
          actor: { id: 'a1', display_name: '  Hương  ', avatar_url: '' },
          created_at: '2026-12-25T10:00:00.000Z',
        },
      ],
      count: 1,
      limit: 20,
      offset: 0,
    });
    expect(parsed.notifications[0]?.actor).toEqual({
      id: 'a1',
      displayName: 'Hương',
      avatarUrl: null,
    });
    expect(parseNotification({ id: 'empty' }).readAt).toBeNull();
  });
});
