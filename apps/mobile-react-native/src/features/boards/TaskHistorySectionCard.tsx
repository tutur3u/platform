import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  EmptyState,
  ErrorState,
  Section,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { failureMessageForKind } from './taskHistoryLogic';
import type { TaskHistoryFailureKind } from './taskHistoryTypes';

export interface TaskHistorySectionCardProps {
  title: string;
  status: ScreenStatus;
  locale: Locale;
  offline?: boolean;
  hasSavedContent?: boolean;
  loadFailure?: TaskHistoryFailureKind | null;
  errorBanner?: string | null;
  emptyMessage: string;
  loadErrorMessage: string;
  trailing?: React.ReactNode;
  onRetry?: () => void;
  testIDPrefix: string;
  children: React.ReactNode;
}

/**
 * Shared inline state frame for Comments, Linked resources, and Activity.
 * Enforces all five states (loading, empty, error with retry, offline,
 * no-permission) without leaking cached records or buttons when denied.
 */
export function TaskHistorySectionCard({
  title,
  status,
  locale,
  offline = false,
  hasSavedContent = false,
  loadFailure = null,
  errorBanner = null,
  emptyMessage,
  loadErrorMessage,
  trailing,
  onRetry,
  testIDPrefix,
  children,
}: TaskHistorySectionCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (status === 'no-permission') {
    return (
      <Section title={title} grouped={false}>
        <Card testID={`${testIDPrefix}-no-permission`}>
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.screenNoPermissionTitle}
            description={m.taskCollabForbidden}
          />
        </Card>
      </Section>
    );
  }

  const showOfflineBanner = offline && hasSavedContent;

  const renderStatusBody = () => {
    if (showOfflineBanner) {
      return children;
    }

    switch (status) {
      case 'loading':
        return (
          <View testID={`${testIDPrefix}-loading`}>
            <SkeletonRows count={2} loadingLabel={m.commonLoading} />
          </View>
        );
      case 'error': {
        if (offline || loadFailure === 'offline') {
          return (
            <Card testID={`${testIDPrefix}-offline`}>
              <EmptyState
                icon="cloud-offline-outline"
                tone="orange"
                title={m.screenOfflineTitle}
                description={m.taskCollabOffline}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
              />
            </Card>
          );
        }
        const resolvedError = loadFailure
          ? failureMessageForKind(loadFailure, loadErrorMessage, locale)
          : loadErrorMessage;
        const canRetry = loadFailure !== 'forbidden' && Boolean(onRetry);
        return (
          <Card testID={`${testIDPrefix}-error`}>
            <ErrorState
              title={resolvedError}
              retryLabel={canRetry ? m.commonRetry : undefined}
              onRetry={canRetry ? onRetry : undefined}
            />
          </Card>
        );
      }
      case 'empty': {
        if (offline) {
          return (
            <Card testID={`${testIDPrefix}-offline`}>
              <EmptyState
                icon="cloud-offline-outline"
                tone="orange"
                title={m.screenOfflineTitle}
                description={m.taskCollabOffline}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
              />
            </Card>
          );
        }
        return (
          <View style={{ gap: theme.space['2'] }}>
            <Card testID={`${testIDPrefix}-empty`}>
              <Text variant="body-sm" tone="muted" align="center">
                {emptyMessage}
              </Text>
            </Card>
            {children}
          </View>
        );
      }
      case 'ready':
        return children;
    }
  };

  return (
    <Section title={title} trailing={trailing} grouped={false}>
      <View style={{ gap: theme.space['2'] }}>
        {showOfflineBanner ? (
          <Banner
            testID={`${testIDPrefix}-offline-banner`}
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.taskCollabOffline}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}
        {errorBanner ? (
          <Banner
            testID={`${testIDPrefix}-error-banner`}
            tone="error"
            title={errorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}
        {renderStatusBody()}
      </View>
    </Section>
  );
}
