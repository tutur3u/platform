import React, { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage } from '../../l10n';
import { Avatar, Badge, Text, useTheme } from '../../ui';
import type { ChatConversationSummary } from './types';

export interface ChatListRowProps {
  item: ChatConversationSummary;
  onPressId: (conversationId: string) => void;
  untitledLabel: string;
  pinnedLabel: string;
  fromYouTemplate: string;
  noMessagesLabel: string;
}

export const ChatListRow = React.memo(function ChatListRow({
  item,
  onPressId,
  untitledLabel,
  pinnedLabel,
  fromYouTemplate,
  noMessagesLabel,
}: ChatListRowProps) {
  const theme = useTheme();
  const handlePress = useCallback(() => {
    onPressId(item.id);
  }, [item.id, onPressId]);

  const title = item.title.trim() || untitledLabel;
  const preview =
    item.preview.trim().length === 0
      ? noMessagesLabel
      : item.fromSelf
        ? formatMessage(fromYouTemplate, { message: item.preview })
        : item.preview;

  const unreadLabel =
    item.unreadCount > 99
      ? '99+'
      : item.unreadCount > 0
        ? String(item.unreadCount)
        : null;

  const baseStyle = useMemo(
    () => [
      styles.row,
      {
        minHeight: 68,
        paddingHorizontal: theme.mobile.gutter,
        paddingVertical: theme.space['3'],
        borderBottomColor: theme.colors.border,
        gap: theme.space['3'],
      },
    ],
    [theme.colors.border, theme.mobile.gutter, theme.space]
  );

  const pressedStyle = useMemo(
    () => ({ backgroundColor: theme.colors.hover }),
    [theme.colors.hover]
  );

  const rowStyle = useCallback(
    ({ pressed }: { pressed: boolean }) =>
      pressed ? [...baseStyle, pressedStyle] : baseStyle,
    [baseStyle, pressedStyle]
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={handlePress}
      style={rowStyle}
      testID={`chat-row-${item.id}`}
    >
      <Avatar name={title} size={40} />
      <View style={styles.body}>
        <View style={styles.topLine}>
          <Text variant="ui" style={styles.flex} numberOfLines={1}>
            {title}
          </Text>
          <Text variant="small" tone="muted">
            {item.timeLabel}
          </Text>
        </View>
        <View style={styles.bottomLine}>
          <Text
            variant="body"
            tone="muted"
            style={styles.flex}
            numberOfLines={1}
          >
            {preview}
          </Text>
          {item.pinned ? <Badge label={pinnedLabel} tone="gray" /> : null}
          {unreadLabel ? <Badge label={unreadLabel} tone="blue" /> : null}
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  body: {
    flex: 1,
    gap: 4,
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
