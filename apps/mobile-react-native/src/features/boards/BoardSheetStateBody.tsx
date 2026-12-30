import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
  type ScreenStatus,
} from '../../ui';

export interface BoardSheetStateBodyProps {
  status: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  testIDPrefix: string;
  errorTitle: string;
  errorDescription?: string;
  emptyTitle: string;
  emptyDescription?: string;
  skeletonCount?: number;
  onRetry?: () => void;
}

/**
 * Shared non-ready state renderer for board sheets (no-permission, loading,
 * error with retry, empty, and offline-without-cache).
 * Returns null when `status === 'ready'`.
 */
export function BoardSheetStateBody({
  status,
  offline = false,
  locale = 'en',
  testIDPrefix,
  errorTitle,
  errorDescription,
  emptyTitle,
  emptyDescription,
  skeletonCount = 4,
  onRetry,
}: BoardSheetStateBodyProps): React.ReactElement | null {
  const m = getMessages(locale);

  if (status === 'ready') return null;

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID={`${testIDPrefix}-no-permission`}
        icon="lock-closed-outline"
        tone="gray"
        title={m.taskBoardsAccessDeniedTitle}
        description={m.taskBoardsAccessDeniedDescription}
      />
    );
  }

  if (status === 'loading') {
    return (
      <SkeletonRows count={skeletonCount} loadingLabel={m.commonLoading} />
    );
  }

  if (offline) {
    return (
      <EmptyState
        testID={`${testIDPrefix}-offline-empty`}
        icon="cloud-offline-outline"
        tone="orange"
        title={m.screenOfflineTitle}
        description={m.screenOfflineDescription}
        actionLabel={onRetry ? m.commonRetry : undefined}
        onAction={onRetry}
      />
    );
  }

  if (status === 'error') {
    return (
      <ErrorState
        testID={`${testIDPrefix}-load-error`}
        title={errorTitle}
        description={errorDescription}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }

  return (
    <EmptyState
      testID={`${testIDPrefix}-empty`}
      icon="albums-outline"
      tone="gray"
      title={emptyTitle}
      description={emptyDescription}
    />
  );
}
