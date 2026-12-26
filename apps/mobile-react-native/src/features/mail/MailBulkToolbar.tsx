import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Messages } from '../../l10n';
import { IconButton, Text, useTheme } from '../../ui';
import type { MailSystemFolderKey } from './organizeTypes';
import type { MailBulkAction } from './restTypes';

export interface MailBulkToolbarProps {
  readonly selectionLabel: string;
  readonly systemFolder: MailSystemFolderKey;
  readonly isRestore: boolean;
  readonly allRead: boolean;
  readonly allStarred: boolean;
  readonly controlsDisabled: boolean;
  readonly m: Messages;
  readonly onClearSelection: () => void;
  readonly onRunAction: (action: MailBulkAction) => void;
  readonly onOpenMenu: () => void;
}

export function MailBulkToolbar({
  selectionLabel,
  systemFolder,
  isRestore,
  allRead,
  allStarred,
  controlsDisabled,
  m,
  onClearSelection,
  onRunAction,
  onOpenMenu,
}: MailBulkToolbarProps) {
  const theme = useTheme();

  return (
    <View
      testID="mail-bulk-toolbar"
      style={[
        styles.toolbar,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
          paddingHorizontal: theme.space['2'],
          paddingVertical: theme.space['1'],
          gap: theme.space['1'],
        },
      ]}
    >
      <IconButton
        testID="mail-bulk-clear"
        icon="close"
        accessibilityLabel={m.commonCancel}
        disabled={controlsDisabled}
        onPress={onClearSelection}
      />

      <Text
        testID="mail-bulk-count"
        variant="ui-sm"
        accessibilityLabel={selectionLabel}
        style={styles.countText}
      >
        {selectionLabel}
      </Text>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.actionsRow, { gap: theme.space['1'] }]}
        style={styles.actionsScroll}
      >
        {isRestore ? (
          <IconButton
            testID="mail-bulk-restore"
            icon="mail-outline"
            accessibilityLabel={m.mailRestore}
            disabled={controlsDisabled}
            onPress={() => onRunAction('restore')}
          />
        ) : (
          <IconButton
            testID="mail-bulk-archive"
            icon="archive-outline"
            accessibilityLabel={m.mailArchive}
            disabled={controlsDisabled}
            onPress={() => onRunAction('archive')}
          />
        )}

        {systemFolder !== 'trash' ? (
          <IconButton
            testID="mail-bulk-trash"
            icon="trash-outline"
            accessibilityLabel={m.mailTrash}
            disabled={controlsDisabled}
            onPress={() => onRunAction('trash')}
          />
        ) : null}

        {allRead ? (
          <IconButton
            testID="mail-bulk-mark_unread"
            icon="mail-unread-outline"
            accessibilityLabel={m.mailMarkUnread}
            disabled={controlsDisabled}
            onPress={() => onRunAction('mark_unread')}
          />
        ) : (
          <IconButton
            testID="mail-bulk-mark_read"
            icon="mail-open-outline"
            accessibilityLabel={m.mailMarkRead}
            disabled={controlsDisabled}
            onPress={() => onRunAction('mark_read')}
          />
        )}

        {allStarred ? (
          <IconButton
            testID="mail-bulk-unstar"
            icon="star"
            accessibilityLabel={m.mailUnstar}
            disabled={controlsDisabled}
            onPress={() => onRunAction('unstar')}
          />
        ) : (
          <IconButton
            testID="mail-bulk-star"
            icon="star-outline"
            accessibilityLabel={m.mailStar}
            disabled={controlsDisabled}
            onPress={() => onRunAction('star')}
          />
        )}
      </ScrollView>

      <IconButton
        testID="mail-bulk-menu"
        icon="ellipsis-vertical"
        accessibilityLabel={m.commonMoreOptions}
        disabled={controlsDisabled}
        onPress={onOpenMenu}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  countText: {
    marginRight: 4,
  },
  actionsScroll: {
    flex: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
