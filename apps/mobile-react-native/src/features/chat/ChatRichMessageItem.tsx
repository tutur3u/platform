import React, { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, IconButton, Text, useTheme } from '../../ui';
import { ChatAttachmentCard } from './ChatAttachmentViews';
import { ChatMessageReactionsBar } from './ChatMessageReactionsBar';
import { ChatReplyQuote } from './ChatReplyQuote';
import {
  isChatMessageDeleted,
  isMessageSynced,
  resolveChatMessageSenderName,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatRichMessage,
} from './messageTypes';

export interface ChatRichMessageItemProps {
  message: ChatRichMessage;
  currentUserId?: string | null;
  showSenderName?: boolean;
  replyParent?: ChatRichMessage | null;
  highlighted?: boolean;
  readOnly?: boolean;
  canOpenActions: boolean;
  permissions: ChatMessagePermissions;
  onJumpToReply?: (parentMessageId: string) => void;
  onOpenActions?: (message: ChatRichMessage) => void;
  onToggleReaction?: (message: ChatRichMessage, emoji: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onPreviewMedia?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void;
  onOpenAttachment?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void | Promise<void>;
  onRetryAttachment?: (attachmentId: string) => void;
  locale?: Locale;
}

export const ChatRichMessageItem = React.memo(function ChatRichMessageItem({
  message,
  currentUserId,
  showSenderName = true,
  replyParent = null,
  highlighted = false,
  readOnly = false,
  canOpenActions,
  permissions,
  onJumpToReply,
  onOpenActions,
  onToggleReaction,
  onRetryMessage,
  onPreviewMedia,
  onOpenAttachment,
  onRetryAttachment,
  locale = 'en',
}: ChatRichMessageItemProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const synced = isMessageSynced(message);
  const deleted = isChatMessageDeleted(message);
  const isSystem = message.kind === 'system';

  const handleOpenActions = useCallback(() => {
    if (!canOpenActions || deleted || message.streaming) return;
    onOpenActions?.(message);
  }, [canOpenActions, deleted, message, onOpenActions]);

  const handleToggleReaction = useCallback(
    (emoji: string) => {
      onToggleReaction?.(message, emoji);
    },
    [message, onToggleReaction]
  );

  const handleRetry = useCallback(() => {
    onRetryMessage?.(message.id);
  }, [message.id, onRetryMessage]);

  const handleJump = useCallback(() => {
    if (replyParent && onJumpToReply) {
      onJumpToReply(replyParent.id);
    }
  }, [onJumpToReply, replyParent]);

  const bubbleStyle = useMemo(
    () => [
      styles.bubble,
      {
        borderRadius: theme.radius.lg,
        paddingHorizontal: theme.space['3'],
        paddingVertical: theme.space['2'],
        gap: theme.space['2'],
        backgroundColor: deleted
          ? 'transparent'
          : message.mine
            ? theme.colors.accent
            : theme.colors.surface,
        borderColor: highlighted
          ? theme.colors.ring
          : message.deliveryStatus === 'failed'
            ? theme.colors.destructive
            : theme.colors.border,
        borderWidth: highlighted ? 2 : 1,
      },
    ],
    [
      deleted,
      highlighted,
      message.deliveryStatus,
      message.mine,
      theme.colors.accent,
      theme.colors.border,
      theme.colors.destructive,
      theme.colors.ring,
      theme.colors.surface,
      theme.radius.lg,
      theme.space,
    ]
  );

  if (isSystem) {
    return (
      <View
        testID={`chat-system-msg-${message.id}`}
        style={[
          styles.systemWrap,
          {
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['2'],
          },
        ]}
      >
        <View
          style={[
            styles.systemPill,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.full,
              paddingHorizontal: theme.space['3'],
              paddingVertical: theme.space['1'],
            },
          ]}
        >
          <Text variant="small" tone="muted" align="center">
            {message.content.trim() || m.chatSystemEvent}
          </Text>
        </View>
      </View>
    );
  }

  const reactions = deleted ? [] : (message.reactions ?? []);
  const attachments = deleted ? [] : (message.attachments ?? []);
  const canReactToMessage =
    !deleted && synced && !readOnly && permissions.canReact;
  const senderLabel = resolveChatMessageSenderName(
    message,
    m.chatUnknownSender
  );
  const metaParts = [
    message.timeLabel,
    message.edited && !deleted ? m.chatEdited : null,
  ].filter(Boolean);

  return (
    <View
      testID={`chat-msg-${message.id}`}
      style={[
        styles.wrapper,
        message.mine ? styles.alignEnd : styles.alignStart,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['1.5'],
        },
      ]}
    >
      {!message.mine && showSenderName ? (
        <Text variant="small" tone="muted">
          {senderLabel}
        </Text>
      ) : null}

      <Pressable
        testID={`chat-msg-bubble-${message.id}`}
        onLongPress={
          canOpenActions && !deleted && !message.streaming
            ? handleOpenActions
            : undefined
        }
        style={bubbleStyle}
      >
        {!deleted && message.replyToMessageId ? (
          <ChatReplyQuote
            parent={replyParent}
            onPress={replyParent && onJumpToReply ? handleJump : undefined}
            locale={locale}
            testID={`chat-msg-reply-${message.id}`}
          />
        ) : null}

        {deleted ? (
          <Text
            variant="body"
            tone="muted"
            testID={`chat-msg-deleted-${message.id}`}
          >
            {m.chatMessageDeleted}
          </Text>
        ) : message.content.length > 0 ? (
          <Text variant="body" tone="default">
            {message.content}
          </Text>
        ) : null}

        {attachments.length > 0 ? (
          <View style={{ gap: theme.space['2'] }}>
            {attachments.map((attachment) => (
              <ChatAttachmentCard
                key={attachment.id}
                attachment={attachment}
                canOpen={permissions.canOpenAttachments}
                onPreviewMedia={onPreviewMedia}
                onOpen={onOpenAttachment}
                onRetryAttachment={onRetryAttachment}
                locale={locale}
              />
            ))}
          </View>
        ) : null}
      </Pressable>

      {reactions.length > 0 ? (
        <ChatMessageReactionsBar
          reactions={reactions}
          currentUserId={currentUserId}
          canReact={canReactToMessage}
          onToggleReaction={
            canReactToMessage ? handleToggleReaction : undefined
          }
          onOpenReactionPicker={
            canReactToMessage && canOpenActions ? handleOpenActions : undefined
          }
          locale={locale}
          testIDPrefix={`chat-msg-${message.id}-reaction`}
        />
      ) : null}

      <View style={styles.metaRow}>
        <Text variant="small" tone="muted">
          {metaParts.join(' · ')}
        </Text>

        {message.deliveryStatus === 'sending' ? (
          <Badge label={m.chatMessageSending} tone="blue" />
        ) : null}

        {message.deliveryStatus === 'unsent' ? (
          <Badge label={m.chatStatusUnsent} tone="gray" />
        ) : null}

        {message.deliveryStatus === 'failed' ? (
          <>
            <Badge label={m.chatStatusFailed} tone="red" />
            {onRetryMessage ? (
              <Button
                label={m.chatRetry}
                variant="ghost"
                size="sm"
                onPress={handleRetry}
                testID={`chat-retry-${message.id}`}
              />
            ) : null}
          </>
        ) : null}

        {canOpenActions && !deleted && !message.streaming ? (
          <IconButton
            icon="ellipsis-horizontal"
            size={18}
            accessibilityLabel={m.commonMoreOptions}
            onPress={handleOpenActions}
            testID={`chat-msg-actions-${message.id}`}
          />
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
    maxWidth: '84%',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  systemWrap: {
    alignItems: 'center',
  },
  systemPill: {
    maxWidth: '85%',
  },
});
