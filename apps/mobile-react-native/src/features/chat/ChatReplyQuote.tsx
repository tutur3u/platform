import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { IconButton, Text, useTheme } from '../../ui';
import {
  getMessagePreviewText,
  resolveChatMessageSenderName,
  type ChatRichMessage,
} from './messageTypes';

export interface ChatReplyQuoteProps {
  parent: ChatRichMessage | null;
  draft?: boolean;
  onPress?: () => void;
  onCancel?: () => void;
  locale?: Locale;
  testID?: string;
}

export const ChatReplyQuote = React.memo(function ChatReplyQuote({
  parent,
  draft = false,
  onPress,
  onCancel,
  locale = 'en',
  testID,
}: ChatReplyQuoteProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const senderName = resolveChatMessageSenderName(parent, m.chatUnknownSender);

  const title = !parent
    ? m.chatOriginalUnavailable
    : draft
      ? formatMessage(m.chatReplyingTo, { name: senderName }, locale)
      : senderName;

  const preview = parent
    ? getMessagePreviewText(parent, m.chatMessageDeleted, (count) =>
        formatMessage(m.chatAttachmentCount, { count }, locale)
      )
    : '';

  const interactive = Boolean(parent && onPress && !draft);

  const quoteContent = (
    <View
      style={[
        styles.quoteBox,
        {
          backgroundColor: theme.colors.surfaceSunken,
          borderLeftColor: theme.colors.primary,
          borderRadius: theme.radius.sm,
          paddingHorizontal: theme.space['3'],
          paddingVertical: theme.space['2'],
        },
      ]}
    >
      <Text
        variant="small"
        tone={parent ? 'default' : 'muted'}
        numberOfLines={1}
      >
        {title}
      </Text>
      {preview.length > 0 ? (
        <Text variant="body-sm" tone="muted" numberOfLines={1}>
          {preview}
        </Text>
      ) : null}
    </View>
  );

  if (draft) {
    return (
      <View
        testID={testID ?? 'chat-reply-draft'}
        style={[styles.draftRow, { gap: theme.space['2'] }]}
      >
        <View style={styles.flex}>{quoteContent}</View>
        {onCancel ? (
          <IconButton
            icon="close"
            size={18}
            accessibilityLabel={m.chatCancelReply}
            onPress={onCancel}
            testID="chat-cancel-reply"
          />
        ) : null}
      </View>
    );
  }

  if (!interactive) {
    return <View testID={testID ?? 'chat-reply-quote'}>{quoteContent}</View>;
  }

  return (
    <Pressable
      testID={testID ?? 'chat-reply-quote'}
      accessibilityRole="button"
      accessibilityLabel={m.chatJumpToOriginal}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pressable,
        {
          minHeight: theme.mobile.touchTarget,
          opacity: pressed ? 0.78 : 1,
        },
      ]}
    >
      {quoteContent}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  draftRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pressable: {
    justifyContent: 'center',
  },
  quoteBox: {
    borderLeftWidth: 3,
    gap: 2,
  },
});
