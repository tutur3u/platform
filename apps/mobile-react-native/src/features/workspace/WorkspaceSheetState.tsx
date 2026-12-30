import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ErrorState,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import type { AvatarImageSource } from './partsTypes';

export interface WorkspaceSheetStateProps {
  status: Exclude<ScreenStatus, 'ready'>;
  offline?: boolean;
  locale?: Locale;
  emptyIcon?: IconName;
  emptyTitle: string;
  emptyDescription?: string;
  errorTitle: string;
  errorDescription?: string;
  skeletonCount?: number;
  onRetry?: () => void;
  testIDPrefix: string;
}

export function WorkspaceSheetState({
  status,
  offline = false,
  locale = 'en',
  emptyIcon = 'business-outline',
  emptyTitle,
  emptyDescription,
  errorTitle,
  errorDescription,
  skeletonCount = 3,
  onRetry,
  testIDPrefix,
}: WorkspaceSheetStateProps) {
  const m = getMessages(locale);

  switch (status) {
    case 'loading':
      return (
        <SkeletonRows
          testID={`${testIDPrefix}-loading`}
          count={skeletonCount}
          loadingLabel={m.commonLoading}
        />
      );
    case 'no-permission':
      return (
        <EmptyState
          testID={`${testIDPrefix}-no-permission`}
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    case 'error':
      if (offline) {
        return (
          <EmptyState
            testID={`${testIDPrefix}-offline`}
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <ErrorState
          testID={`${testIDPrefix}-error`}
          title={errorTitle}
          description={errorDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    case 'empty':
      if (offline) {
        return (
          <EmptyState
            testID={`${testIDPrefix}-offline`}
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <EmptyState
          testID={`${testIDPrefix}-empty`}
          icon={emptyIcon}
          tone="blue"
          title={emptyTitle}
          description={emptyDescription}
        />
      );
  }
}

export interface AvatarSourceSheetProps {
  visible: boolean;
  description: string;
  locale?: Locale;
  onSelect: (source: AvatarImageSource) => void;
  onClose: () => void;
  testID?: string;
}

export function AvatarSourceSheet({
  visible,
  description,
  locale = 'en',
  onSelect,
  onClose,
  testID,
}: AvatarSourceSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.selectImageSource}
      closeLabel={m.commonClose}
      testID={testID}
      footer={
        <Button
          testID={testID ? `${testID}-cancel` : undefined}
          label={m.commonCancel}
          variant="outline"
          fullWidth
          onPress={onClose}
        />
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        <Text variant="body-sm" tone="muted">
          {description}
        </Text>
        <Section>
          <ListRow
            testID={testID ? `${testID}-camera` : undefined}
            title={m.camera}
            leadingIcon="camera-outline"
            divider
            onPress={() => onSelect('camera')}
          />
          <ListRow
            testID={testID ? `${testID}-gallery` : undefined}
            title={m.gallery}
            leadingIcon="images-outline"
            onPress={() => onSelect('gallery')}
          />
        </Section>
      </View>
    </Sheet>
  );
}
