import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  formatNotificationDisplayCopy,
  notificationOpenActionLabel,
  notificationTypeIcon,
  notificationTypeTone,
  planNotificationOpen,
} from './notificationRouting';
import type { NotificationDetailSheetProps } from './partsTypes';

export function NotificationDetailSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorDescription,
  locale = 'en',
  notification,
  accessibleWorkspaces,
  currentWorkspaceId,
  targetUnavailable = false,
  canViewContent = false,
  onOpenTarget,
  onToggleRead,
  onRetry,
  onClose,
}: NotificationDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const identity = `${scopeKey}:${notification?.id ?? 'none'}`;
  const activeIdentityRef = useRef(identity);
  activeIdentityRef.current = identity;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [optimisticRead, setOptimisticRead] = useState<boolean | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const readLock = useSubmitLock();
  const openLock = useSubmitLock();

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setOptimisticRead(null);
      setReadError(null);
      setOpenError(null);
      if (visible) {
        onCloseRef.current();
      }
    }
  }, [scopeKey, visible]);

  useEffect(() => {
    setOptimisticRead(null);
    setReadError(null);
    setOpenError(null);
  }, [identity]);

  useEffect(() => {
    if (!visible) {
      setReadError(null);
      setOpenError(null);
    }
  }, [visible]);

  useEffect(() => {
    setOptimisticRead(null);
  }, [notification?.read]);

  const plan = useMemo(() => {
    if (!notification) return null;
    return planNotificationOpen(notification, {
      accessibleWorkspaces,
      currentWorkspaceId,
    });
  }, [notification, accessibleWorkspaces, currentWorkspaceId]);

  const isTargetUnavailable =
    targetUnavailable ||
    (plan !== null && plan.kind === 'details' && plan.targetUnavailable);

  const contentHidden =
    status === 'no-permission' ||
    !canViewContent ||
    (plan !== null && plan.kind === 'details' && plan.contentRevoked);

  const display = useMemo(() => {
    if (!notification || contentHidden) return null;
    return formatNotificationDisplayCopy(notification, m);
  }, [notification, contentHidden, m]);

  const displayedRead = optimisticRead ?? notification?.read ?? false;

  const handleToggleRead = () => {
    if (!notification || !onToggleRead || status === 'no-permission') return;
    const requestIdentity = identity;
    const previousRead = displayedRead;
    const nextRead = !previousRead;

    readLock.run(async () => {
      setReadError(null);
      setOptimisticRead(nextRead);
      try {
        const result = await onToggleRead(notification.id, nextRead);
        if (activeIdentityRef.current !== requestIdentity) return;
        if (result === false) {
          setOptimisticRead(previousRead);
          setReadError(m.notificationsReadError);
        }
      } catch {
        if (activeIdentityRef.current !== requestIdentity) return;
        setOptimisticRead(previousRead);
        setReadError(m.notificationsReadError);
      }
    });
  };

  const handleOpenTarget = () => {
    if (
      !notification ||
      !onOpenTarget ||
      contentHidden ||
      isTargetUnavailable ||
      !plan ||
      plan.kind !== 'navigate'
    ) {
      return;
    }
    const requestIdentity = identity;
    openLock.run(async () => {
      setOpenError(null);
      try {
        await onOpenTarget(plan.location, {
          switchToWorkspaceId: plan.switchToWorkspaceId,
        });
      } catch {
        if (activeIdentityRef.current !== requestIdentity) return;
        setOpenError(m.notificationsOpenUnsupported);
      }
    });
  };

  const sheetTitle =
    status === 'ready' && display ? display.title : m.notificationsTitle;

  const renderContent = () => {
    if (status === 'loading') {
      return (
        <View style={{ paddingVertical: theme.space['2'] }}>
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      );
    }

    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="notification-detail-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }

    if (status === 'error') {
      if (offline) {
        return (
          <EmptyState
            testID="notification-detail-offline"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.notificationsOfflineTitle}
            description={m.notificationsOfflineMessage}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <ErrorState
          testID="notification-detail-error"
          title={m.notificationsLoadErrorTitle}
          description={errorDescription ?? m.notificationsLoadErrorMessage}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty' || !notification) {
      if (offline) {
        return (
          <EmptyState
            testID="notification-detail-offline"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.notificationsOfflineTitle}
            description={m.notificationsOfflineMessage}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <EmptyState
          testID="notification-detail-empty"
          icon="notifications-off-outline"
          tone="gray"
          title={m.notificationsTargetUnavailable}
        />
      );
    }

    if (contentHidden) {
      return (
        <View style={{ gap: theme.space['3'] }}>
          {readError ? (
            <Banner
              testID="notification-detail-read-error"
              tone="error"
              title={readError}
            />
          ) : null}
          <EmptyState
            testID="notification-target-unavailable"
            icon="ban-outline"
            tone="gray"
            title={m.notificationsTargetUnavailable}
          />
          {onToggleRead ? (
            <Button
              testID="notification-detail-toggle-read"
              label={
                displayedRead
                  ? m.notificationsMarkUnread
                  : m.notificationsMarkRead
              }
              variant="outline"
              loading={readLock.isLocked}
              onPress={handleToggleRead}
              fullWidth
            />
          ) : null}
        </View>
      );
    }

    const hue = theme.hues[notificationTypeTone(notification.type)];
    const meta = [notification.timeLabel, notification.workspaceName]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(' · ');
    const canNavigate = Boolean(
      plan && plan.kind === 'navigate' && !isTargetUnavailable && onOpenTarget
    );
    const showUnsupportedBanner = Boolean(
      plan && plan.kind === 'details' && plan.unsupportedAddress
    );

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="notification-detail-offline-banner"
            tone="offline"
            title={m.notificationsOfflineBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {isTargetUnavailable && !showUnsupportedBanner ? (
          <Banner
            testID="notification-target-unavailable"
            tone="warning"
            title={m.notificationsTargetUnavailable}
          />
        ) : null}

        {readError ? (
          <Banner
            testID="notification-detail-read-error"
            tone="error"
            title={readError}
          />
        ) : null}

        {openError ? (
          <Banner
            testID="notification-detail-open-error"
            tone="error"
            title={openError}
          />
        ) : null}

        <View style={[styles.metaRow, { gap: theme.space['3'] }]}>
          <View
            accessible={false}
            style={[
              styles.iconTile,
              {
                backgroundColor: hue.calm,
                borderRadius: theme.radius.md,
              },
            ]}
          >
            <Ionicons
              name={notificationTypeIcon(notification.type)}
              size={20}
              color={hue.ink}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.metaText}>
            {meta.length > 0 ? (
              <Text
                testID="notification-detail-meta"
                variant="small"
                tone="muted"
              >
                {meta}
              </Text>
            ) : null}
            {!displayedRead ? (
              <Badge
                testID="notification-detail-unread-badge"
                label={m.notificationsUnreadLabel}
                tone="blue"
              />
            ) : null}
          </View>
        </View>

        {display?.body ? (
          <Text testID="notification-detail-body" variant="body">
            {display.body}
          </Text>
        ) : null}

        {showUnsupportedBanner ? (
          <Banner
            testID="notification-detail-unsupported"
            tone="info"
            title={m.notificationsOpenUnsupported}
          />
        ) : null}

        {canNavigate || onToggleRead ? (
          <View style={[styles.actions, { gap: theme.space['2'] }]}>
            {canNavigate ? (
              <Button
                testID="notification-detail-open-target"
                label={notificationOpenActionLabel(notification.entityType, m)}
                variant="primary"
                loading={openLock.isLocked}
                onPress={handleOpenTarget}
                fullWidth
              />
            ) : null}
            {onToggleRead ? (
              <Button
                testID="notification-detail-toggle-read"
                label={
                  displayedRead
                    ? m.notificationsMarkUnread
                    : m.notificationsMarkRead
                }
                variant="outline"
                loading={readLock.isLocked}
                onPress={handleToggleRead}
                fullWidth
              />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Sheet
      testID="notification-detail-sheet"
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={readLock.isLocked || openLock.isLocked}
    >
      {renderContent()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaText: {
    flex: 1,
    gap: 4,
  },
  actions: {
    paddingTop: 4,
  },
});
