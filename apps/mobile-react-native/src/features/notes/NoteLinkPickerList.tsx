import React from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  EmptyState,
  ErrorState,
  ListRow,
  SkeletonRows,
  type IconName,
} from '../../ui';
import type { NoteLinkKind, NoteLinkOption } from './partsTypes';

export interface NoteLinkPickerListProps {
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  isNoPermission: boolean;
  isColdLoading: boolean;
  isErrorState: boolean;
  isEmptyState: boolean;
  offline: boolean;
  refreshing: boolean;
  activeKind: NoteLinkKind;
  options: readonly NoteLinkOption[];
  disabled: boolean;
  locale?: Locale;
  onSelect: (option: NoteLinkOption) => void;
  onRefresh?: () => void;
}

const KIND_ICONS: Record<NoteLinkKind, IconName> = {
  task: 'checkmark-circle-outline',
  event: 'calendar-outline',
  finance: 'wallet-outline',
  note: 'document-text-outline',
  meeting: 'videocam-outline',
};

export function NoteLinkPickerList({
  locked,
  isNoPermission,
  isColdLoading,
  isErrorState,
  isEmptyState,
  offline,
  refreshing,
  activeKind,
  options,
  disabled,
  locale = 'en',
  onSelect,
  onRefresh,
}: NoteLinkPickerListProps) {
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  if (isNoPermission) {
    return (
      <EmptyState
        testID="note-link-picker-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.screenNoPermissionTitle}
        description={m.screenNoPermissionDescription}
      />
    );
  }

  if (isColdLoading) {
    return (
      <SkeletonRows
        testID="note-link-picker-loading"
        count={4}
        loadingLabel={m.commonLoading}
      />
    );
  }

  if (isErrorState) {
    if (offline) {
      return (
        <EmptyState
          testID="note-link-picker-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRefresh ? m.commonRetry : undefined}
          onAction={onRefresh}
        />
      );
    }
    return (
      <ErrorState
        testID="note-link-picker-error"
        title={m.notesLoadError}
        retryLabel={onRefresh ? m.commonRetry : undefined}
        onRetry={onRefresh}
      />
    );
  }

  if (isEmptyState) {
    if (offline) {
      return (
        <EmptyState
          testID="note-link-picker-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRefresh ? m.commonRetry : undefined}
          onAction={onRefresh}
        />
      );
    }
    return (
      <EmptyState
        testID="note-link-picker-empty"
        icon={KIND_ICONS[activeKind]}
        tone="blue"
        title={m.notesNoLinkResults}
        actionLabel={onRefresh ? m.commonRefresh : undefined}
        onAction={onRefresh}
      />
    );
  }

  return (
    <FlatList
      testID="note-link-picker-list"
      data={options}
      keyExtractor={(item) => `${item.kind}:${item.id}`}
      refreshing={refreshing}
      onRefresh={onRefresh}
      keyboardShouldPersistTaps="handled"
      style={styles.list}
      renderItem={({ item, index }) => (
        <ListRow
          testID={`note-link-option-${item.id}`}
          title={item.title}
          leadingIcon={KIND_ICONS[item.kind]}
          leadingTone="blue"
          trailing={
            item.pendingSync ? (
              <Badge label={m.offlineEditQueued} tone="orange" calm />
            ) : undefined
          }
          divider={index < options.length - 1}
          disabled={disabled}
          onPress={() => onSelect(item)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    maxHeight: 340,
  },
});
