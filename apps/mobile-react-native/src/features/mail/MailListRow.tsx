import React, { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge, Text, useTheme } from '../../ui';
import type { MailThreadSummary } from './types';

export interface MailListRowProps {
  item: MailThreadSummary;
  onPressId: (threadId: string) => void;
  unknownSenderLabel: string;
  noSubjectLabel: string;
  unreadLabel: string;
  starredLabel: string;
  attachmentsLabel: string;
}

export const MailListRow = React.memo(function MailListRow({
  item,
  onPressId,
  unknownSenderLabel,
  noSubjectLabel,
  unreadLabel,
  starredLabel,
  attachmentsLabel,
}: MailListRowProps) {
  const theme = useTheme();
  const handlePress = useCallback(() => {
    onPressId(item.id);
  }, [item.id, onPressId]);

  const sender = item.senderName.trim() || unknownSenderLabel;
  const subject = item.subject.trim() || noSubjectLabel;

  const baseStyle = useMemo(
    () => [
      styles.row,
      {
        minHeight: 72,
        paddingHorizontal: theme.mobile.gutter,
        paddingVertical: theme.space['3'],
        borderBottomColor: theme.colors.border,
        backgroundColor: item.unread
          ? theme.colors.surface
          : theme.colors.background,
        gap: theme.space['1'],
      },
    ],
    [
      item.unread,
      theme.colors.background,
      theme.colors.border,
      theme.colors.surface,
      theme.mobile.gutter,
      theme.space,
    ]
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
      accessibilityLabel={`${sender}, ${subject}${item.unread ? `, ${unreadLabel}` : ''}`}
      onPress={handlePress}
      style={rowStyle}
      testID={`mail-row-${item.id}`}
    >
      <View style={styles.topLine}>
        <Text variant="ui" style={styles.flex} numberOfLines={1}>
          {sender}
        </Text>
        <Text variant="small" tone="muted">
          {item.timeLabel}
        </Text>
      </View>

      <Text variant={item.unread ? 'ui-sm' : 'body'} numberOfLines={1}>
        {subject}
      </Text>

      <View style={styles.bottomLine}>
        <Text
          variant="small"
          tone="muted"
          style={styles.flex}
          numberOfLines={1}
        >
          {item.snippet}
        </Text>
        {item.unread ? <Badge label={unreadLabel} tone="blue" /> : null}
        {item.starred ? <Badge label={starredLabel} tone="orange" /> : null}
        {item.hasAttachments ? (
          <Badge label={attachmentsLabel} tone="gray" />
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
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
