import React from 'react';
import { View } from 'react-native';
import type { Messages } from '../../l10n';
import { ListRow, Section, Sheet, useTheme } from '../../ui';
import type { MailSystemFolderKey } from './organizeTypes';
import type {
  MailBulkAction,
  MailBulkSelectPreset,
  MailBulkTargetKind,
} from './restTypes';

export interface MailBulkOverflowSheetProps {
  visible: boolean;
  title: string;
  systemFolder: MailSystemFolderKey;
  targetKind: MailBulkTargetKind;
  hasCustomLabels: boolean;
  canEditLabels: boolean;
  allRead: boolean;
  hasAnyRead: boolean;
  allStarred: boolean;
  hasAnyStarred: boolean;
  disabled: boolean;
  m: Messages;
  onSelectPreset: (preset: MailBulkSelectPreset) => void;
  onOpenLabels: () => void;
  onOpenSnooze: () => void;
  onRunAction: (action: MailBulkAction) => void;
  onClose: () => void;
}

export function MailBulkOverflowSheet({
  visible,
  title,
  systemFolder,
  targetKind,
  hasCustomLabels,
  canEditLabels,
  allRead,
  hasAnyRead,
  allStarred,
  hasAnyStarred,
  disabled,
  m,
  onSelectPreset,
  onOpenLabels,
  onOpenSnooze,
  onRunAction,
  onClose,
}: MailBulkOverflowSheetProps) {
  const theme = useTheme();
  const showMixedUnread = !allRead && hasAnyRead;
  const showMixedUnstar = !allStarred && hasAnyStarred;

  return (
    <Sheet
      testID="mail-bulk-menu-sheet"
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={m.commonClose}
      dismissDisabled={disabled}
    >
      <View style={{ gap: theme.space['3'] }}>
        <Section grouped>
          <ListRow
            testID="mail-bulk-select-all"
            title={m.mailSelectAll}
            leadingIcon="checkmark-done-outline"
            disabled={disabled}
            divider
            onPress={() => onSelectPreset('all')}
          />
          <ListRow
            testID="mail-bulk-select-unread"
            title={m.mailSelectUnread}
            leadingIcon="mail-unread-outline"
            disabled={disabled}
            divider
            onPress={() => onSelectPreset('unread')}
          />
          <ListRow
            testID="mail-bulk-select-read"
            title={m.mailSelectRead}
            leadingIcon="mail-open-outline"
            disabled={disabled}
            divider
            onPress={() => onSelectPreset('read')}
          />
          <ListRow
            testID="mail-bulk-select-starred"
            title={m.mailSelectStarred}
            leadingIcon="star-outline"
            disabled={disabled}
            divider
            onPress={() => onSelectPreset('starred')}
          />
          <ListRow
            testID="mail-bulk-select-unstarred"
            title={m.mailSelectUnstarred}
            leadingIcon="star-half-outline"
            disabled={disabled}
            onPress={() => onSelectPreset('unstarred')}
          />
        </Section>

        <Section grouped>
          {hasCustomLabels && canEditLabels ? (
            <ListRow
              testID="mail-bulk-open-labels"
              title={m.mailLabels}
              leadingIcon="pricetag-outline"
              disabled={disabled}
              showChevron
              divider
              onPress={onOpenLabels}
            />
          ) : null}

          {targetKind === 'threads' ? (
            systemFolder === 'muted' ? (
              <ListRow
                testID="mail-bulk-unmute"
                title={m.mailUnmute}
                leadingIcon="volume-high-outline"
                disabled={disabled}
                divider
                onPress={() => onRunAction('unmute')}
              />
            ) : (
              <ListRow
                testID="mail-bulk-mute"
                title={m.mailMute}
                leadingIcon="volume-mute-outline"
                disabled={disabled}
                divider
                onPress={() => onRunAction('mute')}
              />
            )
          ) : null}

          {systemFolder === 'snoozed' ? (
            <ListRow
              testID="mail-bulk-unsnooze"
              title={m.mailUnsnooze}
              leadingIcon="alarm-outline"
              disabled={disabled}
              divider={showMixedUnread || showMixedUnstar}
              onPress={() => onRunAction('unsnooze')}
            />
          ) : (
            <ListRow
              testID="mail-bulk-snooze"
              title={m.mailSnooze}
              leadingIcon="time-outline"
              disabled={disabled}
              showChevron
              divider={showMixedUnread || showMixedUnstar}
              onPress={onOpenSnooze}
            />
          )}

          {showMixedUnread ? (
            <ListRow
              testID="mail-bulk-menu-mark_unread"
              title={m.mailMarkUnread}
              leadingIcon="mail-unread-outline"
              disabled={disabled}
              divider={showMixedUnstar}
              onPress={() => onRunAction('mark_unread')}
            />
          ) : null}

          {showMixedUnstar ? (
            <ListRow
              testID="mail-bulk-menu-unstar"
              title={m.mailUnstar}
              leadingIcon="star"
              disabled={disabled}
              onPress={() => onRunAction('unstar')}
            />
          ) : null}
        </Section>
      </View>
    </Sheet>
  );
}
