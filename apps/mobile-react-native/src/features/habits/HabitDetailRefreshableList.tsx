import React, { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  ScreenStateGate,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';

export interface HabitDetailRefreshableListProps {
  /** Account and workspace scope key; changing it resets refresh errors and ignores stale settlements. */
  scopeKey: string;
  /** Owning habit id; changing it resets refresh state. */
  habitId?: string | null;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  isRefreshing?: boolean;
  /** Pull-to-refresh callback; falls back to `onRetry` when omitted (matches Flutter). */
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  isEmpty?: boolean;
  emptyTitle: string;
  emptyIcon?: IconName;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  errorDescription?: string;
  locale?: Locale;
  children?: React.ReactNode;
  testID?: string;
}

export function HabitDetailRefreshableList({
  scopeKey,
  habitId = null,
  status = 'ready',
  offline = false,
  errorBanner,
  isRefreshing = false,
  onRefresh,
  onRetry,
  isEmpty = false,
  emptyTitle,
  emptyIcon = 'list-outline',
  emptyActionLabel,
  onEmptyAction,
  errorDescription,
  locale = 'en',
  children,
  testID = 'habit-detail-refreshable-list',
}: HabitDetailRefreshableListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const scopeToken = `${scopeKey}::${habitId ?? 'none'}`;
  const scopeTokenRef = useRef(scopeToken);
  scopeTokenRef.current = scopeToken;
  const lastRefreshTokenRef = useRef(scopeToken);

  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    setRefreshError(null);
  }, [scopeToken]);

  const refreshLock = useSubmitLock({
    onError: (error) => {
      if (lastRefreshTokenRef.current !== scopeTokenRef.current) return;
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.habitsLoadError;
      setRefreshError(message);
    },
  });

  const refreshHandler = onRefresh ?? onRetry;

  const handleRefresh = () => {
    if (!refreshHandler || isNoPermission) return;
    setRefreshError(null);
    const runToken = scopeTokenRef.current;
    lastRefreshTokenRef.current = runToken;
    refreshLock.run(async () => {
      await refreshHandler();
    });
  };

  const handleRetry = onRetry
    ? () => {
        setRefreshError(null);
        const runToken = scopeTokenRef.current;
        lastRefreshTokenRef.current = runToken;
        refreshLock.run(async () => {
          await onRetry();
        });
      }
    : undefined;

  const showRefreshing = isRefreshing || refreshLock.isLocked;
  const effectiveIsEmpty = isEmpty || status === 'empty';
  const effectiveGateStatus: ScreenStatus =
    status === 'empty' && !offline ? 'ready' : status;

  return (
    <ScreenStateGate
      status={effectiveGateStatus}
      offline={offline}
      hasSavedContent={!effectiveIsEmpty}
      errorBanner={errorBanner}
      emptyIcon={emptyIcon}
      onRetry={handleRetry}
      onEmptyAction={onEmptyAction}
      labels={{
        loading: m.commonLoading,
        emptyTitle,
        emptyActionLabel,
        errorTitle: m.habitsLoadError,
        errorDescription: errorDescription ?? m.homeSectionLoadFailed,
        retryLabel: m.commonRetry,
        offlineTitle: m.screenOfflineTitle,
        offlineDescription: m.screenOfflineDescription,
        noPermissionTitle: m.screenNoPermissionTitle,
        noPermissionDescription: m.screenNoPermissionDescription,
      }}
    >
      {!isNoPermission ? (
        <ScrollView
          testID={testID}
          alwaysBounceVertical
          refreshControl={
            refreshHandler ? (
              <RefreshControl
                refreshing={showRefreshing}
                onRefresh={handleRefresh}
                tintColor={theme.colors.primary}
                colors={[theme.colors.primary]}
                accessibilityLabel={m.commonRefresh}
              />
            ) : undefined
          }
          contentContainerStyle={{
            flexGrow: 1,
            paddingBottom: theme.space['6'],
            gap: theme.space['3'],
          }}
        >
          {refreshError ? (
            <Banner
              testID={`${testID}-refresh-error`}
              title={refreshError}
              tone="error"
              actionLabel={refreshHandler ? m.commonRetry : undefined}
              onAction={refreshHandler ? handleRefresh : undefined}
            />
          ) : null}

          {effectiveIsEmpty ? (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <EmptyState
                testID={`${testID}-empty`}
                icon={emptyIcon}
                title={emptyTitle}
                actionLabel={emptyActionLabel}
                onAction={onEmptyAction}
              />
            </View>
          ) : (
            children
          )}
        </ScrollView>
      ) : null}
    </ScreenStateGate>
  );
}
