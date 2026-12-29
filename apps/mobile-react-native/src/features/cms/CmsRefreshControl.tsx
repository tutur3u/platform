import React, { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages } from '../../l10n';
import {
  Banner,
  EmptyState,
  IconButton,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type {
  CmsRefreshableScrollViewProps,
  CmsRefreshHeaderActionProps,
} from './partsTypes';

/**
 * Header refresh action matching Flutter `cms-refresh` (`cms_page_layout.dart:58-65`).
 * Hidden on `no-permission` or when `canRefresh` is false; disabled while refreshing.
 */
export function CmsRefreshHeaderAction({
  scopeKey,
  status = 'ready',
  refreshing = false,
  disabled = false,
  canRefresh = false,
  locale = 'en',
  onRefresh,
  onRefreshError,
}: CmsRefreshHeaderActionProps) {
  const m = getMessages(locale);
  const activeScopeRef = useRef(scopeKey);
  const scopeEpochRef = useRef(0);
  const previousScopeRef = useRef(scopeKey);
  const requestScopeRef = useRef<string | null>(null);
  const requestEpochRef = useRef(0);
  activeScopeRef.current = scopeKey;

  useEffect(() => {
    if (previousScopeRef.current !== scopeKey) {
      previousScopeRef.current = scopeKey;
      scopeEpochRef.current += 1;
    }
  }, [scopeKey]);

  const lock = useSubmitLock({
    locked: refreshing,
    onError: (error) => {
      if (
        requestScopeRef.current === activeScopeRef.current &&
        requestEpochRef.current === scopeEpochRef.current
      ) {
        onRefreshError?.(error);
      }
    },
  });

  if (status === 'no-permission' || !canRefresh || !onRefresh) {
    return null;
  }

  return (
    <IconButton
      testID="cms-refresh"
      icon="refresh-outline"
      variant="surface"
      accessibilityLabel={m.commonRefresh}
      disabled={disabled || lock.isLocked}
      onPress={() => {
        const requestScope = scopeKey;
        const requestEpoch = scopeEpochRef.current;
        lock.run(async () => {
          requestScopeRef.current = requestScope;
          requestEpochRef.current = requestEpoch;
          await onRefresh();
          if (
            activeScopeRef.current !== requestScope ||
            scopeEpochRef.current !== requestEpoch
          ) {
            return;
          }
        });
      }}
    />
  );
}

/**
 * Pull-to-refresh scroll container matching Flutter `NovaRefreshIndicator` and
 * `_refreshNotice` (`cms_page_layout.dart:86-96, 146-163`).
 */
export function CmsRefreshableScrollView({
  scopeKey,
  status = 'ready',
  offline = false,
  refreshing = false,
  canRefresh = false,
  locale = 'en',
  errorMessage,
  onRefresh,
  contentContainerStyle,
  children,
  testID = 'cms-refreshable-scroll',
}: CmsRefreshableScrollViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [localError, setLocalError] = useState<string | null>(null);
  const activeScopeRef = useRef(scopeKey);
  const scopeEpochRef = useRef(0);
  const previousScopeRef = useRef(scopeKey);
  activeScopeRef.current = scopeKey;

  const refreshLock = useSubmitLock({ locked: refreshing });

  useEffect(() => {
    if (previousScopeRef.current !== scopeKey) {
      previousScopeRef.current = scopeKey;
      scopeEpochRef.current += 1;
      setLocalError(null);
    }
  }, [scopeKey]);

  if (status === 'no-permission') {
    return (
      <View style={styles.center}>
        <EmptyState
          testID="cms-refresh-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.cmsNoAccess}
          description={m.screenNoPermissionDescription}
        />
      </View>
    );
  }

  const triggerRefresh = () => {
    if (!canRefresh || !onRefresh || refreshLock.isLocked) return;
    const requestScope = scopeKey;
    const epoch = scopeEpochRef.current;
    setLocalError(null);

    refreshLock.run(async () => {
      try {
        await onRefresh();
      } catch (err: unknown) {
        if (
          activeScopeRef.current !== requestScope ||
          scopeEpochRef.current !== epoch
        ) {
          return;
        }
        const detail =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : undefined;
        setLocalError(detail ?? m.cmsRefreshFailed);
      }
    });
  };

  const visibleError = errorMessage ?? localError;
  const allowPull = canRefresh && Boolean(onRefresh);

  return (
    <ScrollView
      testID={testID}
      refreshControl={
        allowPull ? (
          <RefreshControl
            refreshing={refreshLock.isLocked}
            onRefresh={triggerRefresh}
            tintColor={theme.colors.primary}
          />
        ) : undefined
      }
      contentContainerStyle={[
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
        },
        contentContainerStyle,
      ]}
    >
      {offline ? (
        <Banner
          testID="cms-refresh-offline"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={allowPull ? m.commonRetry : undefined}
          onAction={allowPull ? triggerRefresh : undefined}
        />
      ) : null}

      {visibleError ? (
        <Banner
          testID="cms-refresh-error"
          tone="error"
          title={m.cmsRefreshFailed}
          description={
            visibleError === m.cmsRefreshFailed ? undefined : visibleError
          }
          actionLabel={
            allowPull && !refreshLock.isLocked ? m.commonRetry : undefined
          }
          onAction={
            allowPull && !refreshLock.isLocked ? triggerRefresh : undefined
          }
        />
      ) : null}

      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
  },
});
