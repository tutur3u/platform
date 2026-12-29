import React, { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Text, useTheme } from '../../ui';
import type { ChatMessageRow } from './types';

export interface ChatMessageItemProps {
  item: ChatMessageRow;
  deletedLabel: string;
  unsentLabel: string;
  failedLabel: string;
  retryLabel: string;
  onRetryById?: (messageId: string) => void;
}

export const ChatMessageItem = React.memo(function ChatMessageItem({
  item,
  deletedLabel,
  unsentLabel,
  failedLabel,
  retryLabel,
  onRetryById,
}: ChatMessageItemProps) {
  const theme = useTheme();
  const handleRetry = useCallback(() => {
    onRetryById?.(item.id);
  }, [item.id, onRetryById]);

  const bubbleStyle = useMemo(
    () => [
      styles.bubble,
      {
        borderRadius: theme.radius.lg,
        paddingHorizontal: theme.space['3'],
        paddingVertical: theme.space['2'],
        backgroundColor: item.mine ? theme.colors.accent : theme.colors.surface,
        borderColor:
          item.deliveryStatus === 'failed'
            ? theme.colors.destructive
            : theme.colors.border,
      },
    ],
    [
      item.deliveryStatus,
      item.mine,
      theme.colors.accent,
      theme.colors.border,
      theme.colors.destructive,
      theme.colors.surface,
      theme.radius.lg,
      theme.space,
    ]
  );

  return (
    <View
      style={[
        styles.wrapper,
        item.mine ? styles.alignEnd : styles.alignStart,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['1'],
        },
      ]}
      testID={`chat-msg-${item.id}`}
    >
      {!item.mine ? (
        <Text variant="small" tone="muted">
          {item.senderName}
        </Text>
      ) : null}

      <View style={bubbleStyle}>
        <Text variant="body" tone={item.deleted ? 'muted' : 'default'}>
          {item.deleted ? deletedLabel : item.content}
        </Text>
      </View>

      <View style={styles.metaRow}>
        <Text variant="small" tone="muted">
          {item.timeLabel}
        </Text>
        {item.deliveryStatus === 'unsent' ? (
          <Badge label={unsentLabel} tone="gray" />
        ) : null}
        {item.deliveryStatus === 'failed' ? (
          <>
            <Badge label={failedLabel} tone="red" />
            {onRetryById ? (
              <Button
                label={retryLabel}
                variant="ghost"
                size="sm"
                onPress={handleRetry}
                testID={`chat-retry-${item.id}`}
              />
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    gap: 4,
  },
  alignStart: {
    alignItems: 'flex-start',
  },
  alignEnd: {
    alignItems: 'flex-end',
  },
  bubble: {
    maxWidth: '82%',
    borderWidth: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
