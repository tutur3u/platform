import React from 'react';
import { View } from 'react-native';
import type { Messages } from '../../l10n';
import {
  Banner,
  EmptyState,
  Skeleton,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { MailSystemFolderKey } from './organizeTypes';
import type { MailBulkOutcomeNotice } from './restHelpers';

export interface MailBulkInactiveStateProps {
  readonly status: ScreenStatus;
  readonly systemFolder: MailSystemFolderKey;
  readonly selectionAllowed: boolean;
  readonly safeErrorBanner: string | null;
  readonly outcome: MailBulkOutcomeNotice | null;
  readonly m: Messages;
  readonly onDismissOutcome: () => void;
  readonly onRetry?: () => void;
}

export function MailBulkInactiveState({
  status,
  systemFolder,
  selectionAllowed,
  safeErrorBanner,
  outcome,
  m,
  onDismissOutcome,
  onRetry,
}: MailBulkInactiveStateProps) {
  const theme = useTheme();

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID="mail-bulk-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.mailTitle}
        description={m.mailAccessRequired}
      />
    );
  }

  if (status === 'loading') {
    return (
      <View
        testID="mail-bulk-loading"
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
        }}
      >
        <Skeleton height={44} radius={theme.radius.md} />
      </View>
    );
  }

  if (status === 'error') {
    return (
      <View
        testID="mail-bulk-error"
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
        }}
      >
        <Banner
          tone="error"
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      </View>
    );
  }

  if (systemFolder === 'drafts' || !selectionAllowed) {
    return outcome ? (
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
        }}
      >
        <Banner
          testID="mail-bulk-outcome"
          tone={outcome.tone}
          title={outcome.title}
        />
      </View>
    ) : null;
  }

  if (!outcome && !safeErrorBanner) return null;

  return (
    <View
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingVertical: theme.space['2'],
        gap: theme.space['2'],
      }}
    >
      {safeErrorBanner ? (
        <Banner
          testID="mail-bulk-error-banner"
          tone="error"
          title={safeErrorBanner}
        />
      ) : null}
      {outcome ? (
        <Banner
          testID="mail-bulk-outcome"
          tone={outcome.tone}
          title={outcome.title}
          actionLabel={m.commonClose}
          onAction={onDismissOutcome}
        />
      ) : null}
    </View>
  );
}

export interface MailBulkBannersProps {
  readonly offline: boolean;
  readonly safeErrorBanner: string | null;
  readonly outcome: MailBulkOutcomeNotice | null;
  readonly m: Messages;
  readonly onDismissOutcome: () => void;
}

export function MailBulkBanners({
  offline,
  safeErrorBanner,
  outcome,
  m,
  onDismissOutcome,
}: MailBulkBannersProps) {
  return (
    <>
      {offline ? (
        <Banner
          testID="mail-bulk-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
        />
      ) : null}

      {safeErrorBanner ? (
        <Banner
          testID="mail-bulk-error-banner"
          tone="error"
          title={safeErrorBanner}
        />
      ) : null}

      {outcome ? (
        <Banner
          testID="mail-bulk-outcome"
          tone={outcome.tone}
          title={outcome.title}
          actionLabel={m.commonClose}
          onAction={onDismissOutcome}
        />
      ) : null}
    </>
  );
}
