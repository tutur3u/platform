import React, { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Avatar, Badge, Button, IconButton, Text, useTheme } from '../../ui';
import { ChatAttachmentCard } from './ChatAttachmentViews';
import { ChatFormattedText } from './ChatFormattedText';
import { ChatLinkPreviewList } from './ChatLinkPreviewList';
import { ChatMessageReactionsBar } from './ChatMessageReactionsBar';
import { ChatReadReceiptRow } from './ChatReadReceiptRow';
import { ChatReplyQuote } from './ChatReplyQuote';
import { formatChatClockTime } from './chatThreadTimeline';
import {
  isMessageSynced,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
} from './messageTypes';
import type {
  ChatLinkPreviewData,
  ChatOpenLinkHandler,
  ChatThreadMessage,
  ChatUserProfile,
} from './threadTypes';

export interface ChatThreadMessageRowProps {
  readonly conversationId: string;
  readonly message: ChatThreadMessage;
  readonly isMine: boolean;
  readonly startsGroup: boolean;
  readonly endsGroup: boolean;
  readonly currentUserId?: string | null;
  readonly showSenderName?: boolean;
  readonly directConversation?: boolean;
  readonly replyParent?: ChatThreadMessage | null;
  readonly highlighted?: boolean;
  readonly readOnly?: boolean;
  readonly canOpenActions: boolean;
  readonly permissions: ChatMessagePermissions;
  readonly timeZone: string;
  readonly use24Hour?: boolean;
  readonly linkPreviews?: readonly ChatLinkPreviewData[];
  readonly seenReaders?: readonly ChatUserProfile[] | null;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  readonly onOpenLink?: ChatOpenLinkHandler;
  readonly onJumpToReply?: (parentMessageId: string) => void;
  readonly onOpenActions?: (message: ChatThreadMessage) => void;
  readonly onToggleReaction?: (
    message: ChatThreadMessage,
    emoji: string
  ) => void;
  readonly onRetryMessage?: (messageId: string) => void;
  readonly onPreviewMedia?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void;
  readonly onOpenAttachment?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void | Promise<void>;
  readonly onRetryAttachment?: (attachmentId: string) => void;
  readonly locale?: Locale;
}

const AVATAR_SIZE = 32;

export const ChatThreadMessageRow = React.memo(function ChatThreadMessageRow({
  conversationId,
  message,
  isMine,
  startsGroup,
  endsGroup,
  currentUserId,
  showSenderName = true,
  directConversation = false,
  replyParent = null,
  highlighted = false,
  readOnly = false,
  canOpenActions,
  permissions,
  timeZone,
  use24Hour,
  linkPreviews,
  seenReaders = null,
  blockedUserIds,
  onOpenLink,
  onJumpToReply,
  onOpenActions,
  onToggleReaction,
  onRetryMessage,
  onPreviewMedia,
  onOpenAttachment,
  onRetryAttachment,
  locale = 'en',
}: ChatThreadMessageRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const synced = isMessageSynced(message);
  const deleted = Boolean(message.deleted || message.deletedAt != null);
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

  const resolvedTimeLabel = useMemo(() => {
    if (message.createdAt) {
      const formatted = formatChatClockTime(message.createdAt, {
        timeZone,
        locale,
        use24Hour,
      });
      if (formatted.length > 0) return formatted;
    }
    return message.timeLabel;
  }, [locale, message.createdAt, message.timeLabel, timeZone, use24Hour]);

  const bubbleStyle = useMemo(() => {
    const round = theme.radius.lg;
    const tight = theme.radius.sm;
    return [
      styles.bubble,
      {
        borderTopLeftRadius: !isMine && !startsGroup ? tight : round,
        borderBottomLeftRadius: !isMine && !endsGroup ? tight : round,
        borderTopRightRadius: isMine && !startsGroup ? tight : round,
        borderBottomRightRadius: isMine && !endsGroup ? tight : round,
        paddingHorizontal: theme.space['3'],
        paddingVertical: theme.space['2'],
        gap: theme.space['2'],
        backgroundColor: deleted
          ? 'transparent'
          : isMine
            ? theme.colors.accent
            : theme.colors.surface,
        borderColor: highlighted
          ? theme.colors.ring
          : message.deliveryStatus === 'failed'
            ? theme.colors.destructive
            : theme.colors.border,
        borderWidth: highlighted ? 2 : 1,
      },
    ];
  }, [
    deleted,
    endsGroup,
    highlighted,
    isMine,
    message.deliveryStatus,
    startsGroup,
    theme.colors.accent,
    theme.colors.border,
    theme.colors.destructive,
    theme.colors.ring,
    theme.colors.surface,
    theme.radius.lg,
    theme.radius.sm,
    theme.space,
  ]);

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
  const senderLabel =
    message.kind === 'assistant'
      ? message.senderName.trim() || 'Mira'
      : message.senderName.trim() || m.chatUnknownSender;
  const isEdited = Boolean((message.edited || message.editedAt) && !deleted);
  const showMeta =
    endsGroup ||
    message.deliveryStatus !== 'sent' ||
    (canOpenActions && !deleted && !message.streaming);
  const metaParts = [
    endsGroup && resolvedTimeLabel ? resolvedTimeLabel : null,
    endsGroup && isEdited ? m.chatEdited : null,
  ].filter(Boolean);

  return (
    <View
      testID={`chat-thread-msg-${message.id}`}
      style={[
        styles.row,
        isMine ? styles.rowMine : styles.rowOther,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: startsGroup ? theme.space['1.5'] : theme.space['0.5'],
          paddingBottom: endsGroup ? theme.space['2'] : theme.space['0.5'],
          gap: theme.space['2'],
        },
      ]}
    >
      {!isMine ? (
        <View style={styles.avatarGutter}>
          {startsGroup ? (
            <Avatar
              name={senderLabel}
              uri={message.senderAvatarUrl}
              size={AVATAR_SIZE}
              tone={message.kind === 'assistant' ? 'purple' : 'blue'}
              style={showSenderName ? styles.avatarOffset : undefined}
            />
          ) : null}
        </View>
      ) : null}

      <View
        style={[styles.column, isMine ? styles.alignEnd : styles.alignStart]}
      >
        {startsGroup && !isMine && showSenderName ? (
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
              style={styles.deletedText}
              testID={`chat-msg-deleted-${message.id}`}
            >
              {m.chatMessageDeleted}
            </Text>
          ) : message.content.length > 0 ? (
            <ChatFormattedText
              content={message.content}
              externalChat={message.externalChat}
              onOpenLink={onOpenLink}
              locale={locale}
              testID={`chat-msg-text-${message.id}`}
            />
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

        {!deleted && linkPreviews && linkPreviews.length > 0 ? (
          <View style={styles.previewsWrap}>
            <ChatLinkPreviewList
              conversationId={conversationId}
              messageSynced={synced}
              deleted={deleted}
              content={message.content}
              externalChat={message.externalChat}
              previews={linkPreviews}
              onOpenLink={onOpenLink}
              locale={locale}
              testID={`chat-msg-previews-${message.id}`}
            />
          </View>
        ) : null}

        {reactions.length > 0 ? (
          <ChatMessageReactionsBar
            reactions={reactions}
            currentUserId={currentUserId}
            canReact={canReactToMessage}
            onToggleReaction={
              canReactToMessage ? handleToggleReaction : undefined
            }
            onOpenReactionPicker={
              canReactToMessage && canOpenActions
                ? handleOpenActions
                : undefined
            }
            locale={locale}
            testIDPrefix={`chat-msg-${message.id}-reaction`}
          />
        ) : null}

        {showMeta ? (
          <View style={styles.metaRow}>
            {metaParts.length > 0 ? (
              <Text variant="small" tone="muted">
                {metaParts.join(' · ')}
              </Text>
            ) : null}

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
        ) : null}

        {seenReaders && seenReaders.length > 0 ? (
          <ChatReadReceiptRow
            readers={seenReaders}
            direct={directConversation}
            blockedUserIds={blockedUserIds}
            locale={locale}
            testID={`chat-msg-receipt-${message.id}`}
          />
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  rowMine: {
    justifyContent: 'flex-end',
  },
  rowOther: {
    justifyContent: 'flex-start',
  },
  avatarGutter: {
    width: AVATAR_SIZE,
  },
  avatarOffset: {
    marginTop: 18,
  },
  column: {
    flex: 1,
    gap: 4,
  },
  alignStart: {
    alignItems: 'flex-start',
  },
  alignEnd: {
    alignItems: 'flex-end',
  },
  bubble: {
    maxWidth: '86%',
  },
  previewsWrap: {
    width: '86%',
  },
  deletedText: {
    fontStyle: 'italic',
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
