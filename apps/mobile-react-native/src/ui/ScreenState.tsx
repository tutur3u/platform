import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Banner } from './Banner';
import { type IconName } from './Button';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { SkeletonRows } from './Skeleton';
import { useTheme } from './theme';

export type ScreenStatus =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'error'
  | 'no-permission';

export interface ScreenStateLabels {
  loading: string;
  emptyTitle: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  errorTitle: string;
  errorDescription?: string;
  retryLabel: string;
  offlineTitle: string;
  offlineDescription: string;
  noPermissionTitle: string;
  noPermissionDescription: string;
}

export interface ScreenStateGateProps {
  status: ScreenStatus;
  /** When true, saved content stays visible beneath an offline banner; a full offline state appears only when nothing is saved. */
  offline?: boolean;
  /** When true, saved content stays visible beneath an offline banner even if a refresh fails or is loading while offline. */
  hasSavedContent?: boolean;
  /** Non-blocking error shown above saved content when status is 'ready'. */
  errorBanner?: string | null;
  labels: ScreenStateLabels;
  emptyIcon?: IconName;
  onRetry?: () => void;
  onEmptyAction?: () => void;
  skeletonCount?: number;
  children: React.ReactNode;
}

export function ScreenStateGate({
  status,
  offline = false,
  hasSavedContent = false,
  errorBanner,
  labels,
  emptyIcon = 'albums-outline',
  onRetry,
  onEmptyAction,
  skeletonCount = 5,
  children,
}: ScreenStateGateProps) {
  const theme = useTheme();

  const renderReadyWithBanners = () => {
    const hasBanners = offline || Boolean(errorBanner);
    if (!hasBanners) return <>{children}</>;

    return (
      <View style={styles.flex}>
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            gap: theme.space['2'],
          }}
        >
          {offline ? (
            <Banner
              testID="screen-offline-banner"
              tone="offline"
              title={labels.offlineTitle}
              description={labels.offlineDescription}
              actionLabel={onRetry ? labels.retryLabel : undefined}
              onAction={onRetry}
            />
          ) : null}
          {errorBanner ? (
            <Banner
              testID="screen-error-banner"
              tone="error"
              title={errorBanner}
              actionLabel={onRetry ? labels.retryLabel : undefined}
              onAction={onRetry}
            />
          ) : null}
        </View>
        <View style={styles.flex}>{children}</View>
      </View>
    );
  };

  if (offline && hasSavedContent && status !== 'no-permission') {
    return renderReadyWithBanners();
  }

  switch (status) {
    case 'loading':
      return (
        <View style={[styles.padded, { padding: theme.mobile.gutter }]}>
          <SkeletonRows count={skeletonCount} loadingLabel={labels.loading} />
        </View>
      );
    case 'no-permission':
      return (
        <View style={styles.center}>
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={labels.noPermissionTitle}
            description={labels.noPermissionDescription}
          />
        </View>
      );
    case 'error':
      if (offline) {
        return (
          <View style={styles.center}>
            <EmptyState
              icon="cloud-offline-outline"
              tone="orange"
              title={labels.offlineTitle}
              description={labels.offlineDescription}
              actionLabel={onRetry ? labels.retryLabel : undefined}
              onAction={onRetry}
            />
          </View>
        );
      }
      return (
        <View style={styles.center}>
          <ErrorState
            title={labels.errorTitle}
            description={labels.errorDescription}
            retryLabel={onRetry ? labels.retryLabel : undefined}
            onRetry={onRetry}
          />
        </View>
      );
    case 'empty':
      if (offline) {
        return (
          <View style={styles.center}>
            <EmptyState
              icon="cloud-offline-outline"
              tone="orange"
              title={labels.offlineTitle}
              description={labels.offlineDescription}
              actionLabel={onRetry ? labels.retryLabel : undefined}
              onAction={onRetry}
            />
          </View>
        );
      }
      return (
        <View style={styles.center}>
          <EmptyState
            icon={emptyIcon}
            tone="blue"
            title={labels.emptyTitle}
            description={labels.emptyDescription}
            actionLabel={onEmptyAction ? labels.emptyActionLabel : undefined}
            onAction={onEmptyAction}
          />
        </View>
      );
    case 'ready':
      return renderReadyWithBanners();
  }
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  padded: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
});
