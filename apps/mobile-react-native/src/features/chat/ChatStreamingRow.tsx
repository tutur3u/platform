import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Avatar, Text, useTheme } from '../../ui';
import { ChatFormattedText } from './ChatFormattedText';
import type { ChatOpenLinkHandler } from './threadTypes';

export interface ChatStreamingRowProps {
  readonly content: string;
  readonly senderName?: string;
  readonly showSenderName?: boolean;
  readonly onOpenLink?: ChatOpenLinkHandler;
  readonly locale?: Locale;
  readonly testID?: string;
}

/**
 * Live streaming assistant message row matching Flutter `_streamingId`.
 * Takes no reactions, replies, deletion, link previews, or read receipts.
 */
export const ChatStreamingRow = React.memo(function ChatStreamingRow({
  content,
  senderName = 'Mira',
  showSenderName = true,
  onOpenLink,
  locale = 'en',
  testID = 'chat-streaming-row',
}: ChatStreamingRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (content.length === 0) return null;

  const label = senderName.trim() || 'Mira';

  return (
    <View
      testID={testID}
      accessibilityLiveRegion="polite"
      style={[
        styles.row,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['1.5'],
          gap: theme.space['2'],
        },
      ]}
    >
      <View style={styles.avatarGutter}>
        <Avatar name={label} size={32} tone="purple" />
      </View>
      <View style={styles.contentColumn}>
        {showSenderName ? (
          <Text variant="small" tone="muted">
            {label}
          </Text>
        ) : null}
        <View
          style={[
            styles.bubble,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.lg,
              paddingHorizontal: theme.space['3'],
              paddingVertical: theme.space['2'],
            },
          ]}
        >
          <ChatFormattedText
            content={content}
            onOpenLink={onOpenLink}
            locale={locale}
            testID={`${testID}-text`}
          />
        </View>
        <View style={[styles.statusRow, { gap: theme.space['1.5'] }]}>
          <ActivityIndicator
            size="small"
            color={theme.colors.mutedForeground}
          />
          <Text variant="small" tone="muted">
            {m.chatStreamingLabel}
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  avatarGutter: {
    width: 32,
    paddingTop: 2,
  },
  contentColumn: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 4,
  },
  bubble: {
    maxWidth: '88%',
    borderWidth: 1,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
