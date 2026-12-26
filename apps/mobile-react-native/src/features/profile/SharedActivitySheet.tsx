import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ListRow,
  Sheet,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { ProfileSharedActivityStats } from './partsTypes';
import { ProfileActivityChart } from './ProfileActivityChart';

export interface SharedActivitySheetProps {
  /** Required account + workspace scope key; resets sheet state and drops late answers on change. */
  scopeKey: string;
  /** Person identifier; switching person clears displayed stats and ignores earlier answers. */
  memberId: string;
  memberName?: string | null;
  visible: boolean;
  onClose: () => void;
  status?: ScreenStatus;
  offline?: boolean;
  stats?: ProfileSharedActivityStats | null;
  onLoadStats?: (
    memberId: string
  ) => Promise<ProfileSharedActivityStats | null>;
  onRefresh?: () => void | Promise<ProfileSharedActivityStats | null | void>;
  locale?: Locale;
  now?: Date;
  timeZone?: string;
}

interface ScopedLoadedStats {
  readonly scopeKey: string;
  readonly memberId: string;
  readonly stats: ProfileSharedActivityStats | null;
  readonly failed: boolean;
  readonly loading: boolean;
}

export function SharedActivitySheet({
  scopeKey,
  memberId,
  memberName,
  visible,
  onClose,
  status = 'ready',
  offline = false,
  stats: propStats,
  onLoadStats,
  onRefresh,
  locale = 'en',
  now,
  timeZone,
}: SharedActivitySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [loaded, setLoaded] = useState<ScopedLoadedStats>({
    scopeKey,
    memberId,
    stats: null,
    failed: false,
    loading: Boolean(onLoadStats && visible && status !== 'no-permission'),
  });
  const [refreshing, setRefreshing] = useState(false);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const onLoadStatsRef = useRef(onLoadStats);
  onLoadStatsRef.current = onLoadStats;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const hasLoadStats = Boolean(onLoadStats);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchMemberStats = useCallback(
    (isPullRefresh: boolean) => {
      const loadStatsFn = onLoadStatsRef.current;
      const refreshFn = onRefreshRef.current;
      const loader = loadStatsFn
        ? () => loadStatsFn(memberId)
        : refreshFn
          ? () => Promise.resolve(refreshFn())
          : null;
      if (!loader) return;

      const generation = ++generationRef.current;
      const targetScope = scopeKey;
      const targetMember = memberId;

      if (isPullRefresh) {
        setRefreshing(true);
      } else {
        setLoaded({
          scopeKey: targetScope,
          memberId: targetMember,
          stats: null,
          failed: false,
          loading: true,
        });
      }

      Promise.resolve()
        .then(() => loader())
        .then(
          (result) => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            if (isPullRefresh) setRefreshing(false);
            if (loadStatsFn) {
              setLoaded({
                scopeKey: targetScope,
                memberId: targetMember,
                stats: result ?? null,
                failed: result === null || result === undefined,
                loading: false,
              });
            } else if (result && typeof result === 'object') {
              setLoaded({
                scopeKey: targetScope,
                memberId: targetMember,
                stats: result,
                failed: false,
                loading: false,
              });
            } else {
              setLoaded((prev) => ({
                ...prev,
                failed: false,
                loading: false,
              }));
            }
          },
          () => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            if (isPullRefresh) setRefreshing(false);
            setLoaded({
              scopeKey: targetScope,
              memberId: targetMember,
              stats: null,
              failed: true,
              loading: false,
            });
          }
        );
    },
    [memberId, scopeKey]
  );

  // Start empty and ignore late answers whenever scopeKey, memberId, or visibility changes.
  useEffect(() => {
    generationRef.current += 1;
    setRefreshing(false);

    if (!visible || status === 'no-permission') {
      setLoaded({
        scopeKey,
        memberId,
        stats: null,
        failed: false,
        loading: false,
      });
      return;
    }

    if (hasLoadStats) {
      fetchMemberStats(false);
    } else {
      setLoaded({
        scopeKey,
        memberId,
        stats: null,
        failed: false,
        loading: false,
      });
    }
  }, [fetchMemberStats, hasLoadStats, memberId, scopeKey, status, visible]);

  const isNoPermission = status === 'no-permission';
  const matchesCurrentScope =
    loaded.scopeKey === scopeKey && loaded.memberId === memberId;

  const activeStats: ProfileSharedActivityStats | null = isNoPermission
    ? null
    : onLoadStats
      ? matchesCurrentScope
        ? loaded.stats
        : null
      : matchesCurrentScope && loaded.stats !== null
        ? loaded.stats
        : (propStats ?? null);

  const isLoading =
    !isNoPermission &&
    (status === 'loading' ||
      (Boolean(onLoadStats) && (!matchesCurrentScope || loaded.loading)));

  const isFailed =
    !isNoPermission &&
    (status === 'error' || (matchesCurrentScope && loaded.failed));

  const isEmpty =
    !isNoPermission &&
    !isLoading &&
    !isFailed &&
    (status === 'empty' || activeStats === null);

  const canRetry = !isNoPermission && Boolean(onLoadStats || onRefresh);

  // Never show a member's name when permission is denied.
  const sheetTitle = isNoPermission
    ? m.profileWorkspaceActivity
    : memberName?.trim() || m.profileTitle;

  const renderContent = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="shared-activity-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }

    if (isLoading && activeStats === null) {
      return (
        <View
          testID="shared-activity-loading"
          style={{ paddingVertical: theme.space['2'] }}
        >
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      );
    }

    if (offline && activeStats === null) {
      return (
        <EmptyState
          testID="shared-activity-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={canRetry ? m.commonRetry : undefined}
          onAction={canRetry ? () => fetchMemberStats(false) : undefined}
        />
      );
    }

    if (isFailed || isEmpty || activeStats === null) {
      return (
        <View
          testID="shared-activity-unavailable"
          style={[
            styles.unavailableBlock,
            { gap: theme.space['3'], paddingVertical: theme.space['4'] },
          ]}
        >
          <Text variant="body" tone="muted">
            {m.profileSharedActivityUnavailable}
          </Text>
          {canRetry ? (
            <Button
              testID="shared-activity-retry"
              label={m.commonRetry}
              variant="outline"
              size="sm"
              onPress={() => fetchMemberStats(false)}
            />
          ) : null}
        </View>
      );
    }

    const rows = [
      { key: 'today', label: m.timerToday, seconds: activeStats.todayTime },
      { key: 'week', label: m.timerThisWeek, seconds: activeStats.weekTime },
      { key: 'month', label: m.timerThisMonth, seconds: activeStats.monthTime },
    ] as const;

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="shared-activity-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={canRetry ? m.commonRetry : undefined}
            onAction={canRetry ? () => fetchMemberStats(true) : undefined}
          />
        ) : null}

        <View
          style={[
            styles.totalsBox,
            {
              borderColor: theme.colors.border,
              borderRadius: theme.radius.lg,
              backgroundColor: theme.colors.surface,
            },
          ]}
        >
          {rows.map((row, index) => (
            <ListRow
              key={row.key}
              testID={`shared-activity-row-${row.key}`}
              title={row.label}
              value={formatMessage(
                m.profileTrackedMinutes,
                { minutes: Math.floor(Math.max(0, row.seconds) / 60) },
                locale
              )}
              divider={index < rows.length - 1}
            />
          ))}
        </View>

        <ProfileActivityChart
          activity={activeStats.dailyActivity}
          locale={locale}
          now={now}
          timeZone={timeZone}
        />
      </View>
    );
  };

  return (
    <Sheet
      testID="shared-activity-sheet"
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      scrollable={false}
    >
      <ScrollView
        testID="shared-activity-scroll"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          canRetry ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchMemberStats(true)}
            />
          ) : undefined
        }
        contentContainerStyle={{ paddingBottom: theme.space['4'] }}
      >
        {renderContent()}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  unavailableBlock: {
    alignItems: 'flex-start',
  },
  totalsBox: {
    borderWidth: 1,
    overflow: 'hidden',
  },
});
