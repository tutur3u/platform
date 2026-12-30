import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  SectionList,
  StyleSheet,
  View,
  type SectionListData,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';

export type NotificationFilter = 'unread' | 'all' | 'read';
export type NotificationDayGroup = 'today' | 'yesterday' | 'earlier';

export interface NotificationItem {
  id: string;
  title: string;
  description?: string;
  timeLabel: string;
  dayGroup: NotificationDayGroup;
  read: boolean;
  invitePending?: boolean;
  isWorkspaceInvite?: boolean;
}

export interface NotificationsScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  activeFilter: NotificationFilter;
  onFilterChange: (filter: NotificationFilter) => void;
  items: readonly NotificationItem[];
  unreadCount: number;
  markingAllRead?: boolean;
  onMarkAllRead?: () => void | Promise<void>;
  onOpenSettings?: () => void;
  onPressItem: (item: NotificationItem) => void;
  onToggleRead?: (item: NotificationItem) => void | Promise<void>;
  onAcceptInvite?: (item: NotificationItem) => void | Promise<void>;
  onDeclineInvite?: (item: NotificationItem) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface NotificationSection {
  key: NotificationDayGroup;
  title: string;
  data: readonly NotificationItem[];
}

const GROUP_ORDER: readonly NotificationDayGroup[] = [
  'today',
  'yesterday',
  'earlier',
];

export function NotificationsScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  activeFilter,
  onFilterChange,
  items,
  unreadCount,
  markingAllRead = false,
  onMarkAllRead,
  onOpenSettings,
  onPressItem,
  onToggleRead,
  onAcceptInvite,
  onDeclineInvite,
  onActionError,
  onRetry,
  onBack,
}: NotificationsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const markAllLock = useSubmitLock({
    locked: markingAllRead,
    onError: onActionError,
  });
  const pendingInviteRef = useRef<Set<string>>(new Set());
  const pendingReadRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const [pendingInviteIds, setPendingInviteIds] = useState<readonly string[]>(
    []
  );
  const [pendingReadIds, setPendingReadIds] = useState<readonly string[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runPerItem = useCallback(
    (
      ref: React.MutableRefObject<Set<string>>,
      setIds: React.Dispatch<React.SetStateAction<readonly string[]>>,
      id: string,
      action: () => void | Promise<void>
    ) => {
      if (ref.current.has(id)) return;
      ref.current.add(id);
      let result: void | Promise<void>;
      try {
        result = action();
      } catch (error: unknown) {
        ref.current.delete(id);
        onActionError?.(error);
        return;
      }
      if (result && typeof (result as Promise<void>).then === 'function') {
        if (mountedRef.current) setIds(Array.from(ref.current));
        Promise.resolve(result)
          .then(
            () => undefined,
            (error: unknown) => {
              onActionError?.(error);
            }
          )
          .finally(() => {
            ref.current.delete(id);
            if (mountedRef.current) setIds(Array.from(ref.current));
          });
      } else {
        ref.current.delete(id);
      }
    },
    [onActionError]
  );

  const filterTabs: readonly TabItem<NotificationFilter>[] = [
    {
      key: 'unread',
      label: m.notificationsFilterUnread,
      count: unreadCount > 0 ? unreadCount : undefined,
    },
    { key: 'all', label: m.notificationsFilterAll },
    { key: 'read', label: m.notificationsFilterRead },
  ];

  const sections = useMemo<
    SectionListData<NotificationItem, NotificationSection>[]
  >(() => {
    const titles: Record<NotificationDayGroup, string> = {
      today: m.notificationsGroupToday,
      yesterday: m.notificationsGroupYesterday,
      earlier: m.notificationsGroupEarlier,
    };
    return GROUP_ORDER.map((group) => ({
      key: group,
      title: titles[group],
      data: items.filter((item) => item.dayGroup === group),
    })).filter((section) => section.data.length > 0);
  }, [
    items,
    m.notificationsGroupEarlier,
    m.notificationsGroupToday,
    m.notificationsGroupYesterday,
  ]);

  const emptyTitle =
    activeFilter === 'unread'
      ? m.notificationsInboxEmptyTitle
      : activeFilter === 'read'
        ? m.notificationsReadEmptyTitle
        : m.notificationsAllEmptyTitle;

  const effectiveStatus: ScreenStatus =
    status === 'ready' && items.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={m.notificationsTitle}
      subtitle={
        unreadCount > 0
          ? formatMessage(m.notificationsSubtitle, { count: unreadCount })
          : undefined
      }
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={styles.headerActions}>
          {onMarkAllRead && (unreadCount > 0 || markAllLock.isLocked) ? (
            <IconButton
              icon="checkmark-done-outline"
              accessibilityLabel={m.notificationsMarkAllRead}
              disabled={markAllLock.isLocked}
              onPress={() => markAllLock.run(() => onMarkAllRead())}
              testID="notifications-mark-all-read"
            />
          ) : null}
          {onOpenSettings ? (
            <IconButton
              icon="options-outline"
              accessibilityLabel={m.notificationsSettings}
              onPress={onOpenSettings}
              testID="notifications-settings"
            />
          ) : null}
        </View>
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
        }}
      >
        <Tabs
          items={filterTabs}
          value={activeFilter}
          onChange={onFilterChange}
          testID="notifications-filter"
        />
      </View>

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={items.length > 0}
        errorBanner={errorBanner}
        emptyIcon="notifications-off-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle,
          emptyDescription:
            activeFilter === 'unread'
              ? m.notificationsInboxEmptyMessage
              : undefined,
          errorTitle: m.notificationsLoadErrorTitle,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<NotificationItem, NotificationSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['2'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item }) => {
            const inviteBusy =
              Boolean(item.invitePending) || pendingInviteIds.includes(item.id);
            const readBusy = pendingReadIds.includes(item.id);
            return (
              <View
                testID={`notification-card-${item.id}`}
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: item.read
                      ? theme.colors.border
                      : theme.colors.primary,
                    borderRadius: theme.radius.lg,
                    padding: theme.space['3'],
                    marginBottom: theme.space['2'],
                    gap: theme.space['2'],
                  },
                ]}
              >
                <Pressable
                  testID={`notification-open-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}${item.read ? '' : `, ${m.notificationsUnreadLabel}`}`}
                  onPress={() => onPressItem(item)}
                  style={({ pressed }) => [
                    styles.cardContent,
                    {
                      minHeight: theme.mobile.touchTarget,
                      opacity: pressed ? 0.82 : 1,
                      gap: theme.space['2'],
                    },
                  ]}
                >
                  <View style={styles.rowHeader}>
                    <View style={styles.titleRow}>
                      {!item.read ? (
                        <Badge label={m.notificationsUnreadLabel} tone="blue" />
                      ) : null}
                      <Text variant="ui" style={styles.flex} numberOfLines={2}>
                        {item.title}
                      </Text>
                    </View>
                    <Text variant="small" tone="muted">
                      {item.timeLabel}
                    </Text>
                  </View>

                  {item.description ? (
                    <Text variant="body" tone="muted" numberOfLines={3}>
                      {item.description}
                    </Text>
                  ) : null}
                </Pressable>

                {(item.isWorkspaceInvite &&
                  (onAcceptInvite || onDeclineInvite)) ||
                onToggleRead ? (
                  <View style={[styles.actions, { gap: theme.space['2'] }]}>
                    {item.isWorkspaceInvite && onAcceptInvite ? (
                      <Button
                        testID={`notification-accept-${item.id}`}
                        label={m.notificationsAcceptInvite}
                        size="sm"
                        disabled={inviteBusy}
                        loading={pendingInviteIds.includes(item.id)}
                        onPress={() =>
                          runPerItem(
                            pendingInviteRef,
                            setPendingInviteIds,
                            item.id,
                            () => onAcceptInvite(item)
                          )
                        }
                      />
                    ) : null}
                    {item.isWorkspaceInvite && onDeclineInvite ? (
                      <Button
                        testID={`notification-decline-${item.id}`}
                        label={m.notificationsDeclineInvite}
                        variant="outline"
                        size="sm"
                        disabled={inviteBusy}
                        onPress={() =>
                          runPerItem(
                            pendingInviteRef,
                            setPendingInviteIds,
                            item.id,
                            () => onDeclineInvite(item)
                          )
                        }
                      />
                    ) : null}
                    {onToggleRead ? (
                      <Button
                        testID={`notification-toggle-read-${item.id}`}
                        label={
                          item.read
                            ? m.notificationsMarkUnread
                            : m.notificationsMarkRead
                        }
                        variant="ghost"
                        size="sm"
                        disabled={readBusy}
                        onPress={() =>
                          runPerItem(
                            pendingReadRef,
                            setPendingReadIds,
                            item.id,
                            () => onToggleRead(item)
                          )
                        }
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  card: {
    borderWidth: 1,
  },
  cardContent: {
    justifyContent: 'center',
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
