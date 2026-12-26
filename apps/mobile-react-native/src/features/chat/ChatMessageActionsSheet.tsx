import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Dialog,
  EmptyState,
  ListRow,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  CHAT_QUICK_REACTIONS,
  canDeleteChatMessage,
  chatMessageAllowsSafetyActions,
  getMessagePreviewText,
  isChatMessageDeleted,
  isMessageSynced,
  resolveChatMessageSenderName,
  type ChatMessagePermissions,
  type ChatRichMessage,
  type ChatSafetyActionKind,
} from './messageTypes';

export interface ChatMessageActionsSheetProps {
  scopeKey: string;
  conversationId: string;
  visible: boolean;
  message: ChatRichMessage | null;
  currentUserId?: string | null;
  status?: ScreenStatus;
  isServerConversation?: boolean;
  readOnly?: boolean;
  composerBlocked?: boolean;
  permissions: ChatMessagePermissions;
  onClose: () => void;
  onToggleReaction?: (
    message: ChatRichMessage,
    emoji: string
  ) => void | Promise<void>;
  onReply?: (message: ChatRichMessage) => void;
  onCopyText?: (message: ChatRichMessage) => void | Promise<void>;
  onDeleteMessage?: (message: ChatRichMessage) => void | Promise<void>;
  onSafetyAction?: (
    message: ChatRichMessage,
    action: ChatSafetyActionKind
  ) => void;
  locale?: Locale;
  testID?: string;
}

export function ChatMessageActionsSheet({
  scopeKey,
  conversationId,
  visible,
  message,
  currentUserId,
  status = 'ready',
  isServerConversation = true,
  readOnly = false,
  composerBlocked = false,
  permissions,
  onClose,
  onToggleReaction,
  onReply,
  onCopyText,
  onDeleteMessage,
  onSafetyAction,
  locale = 'en',
  testID = 'chat-message-actions-sheet',
}: ChatMessageActionsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const messageKey = `${contextKey}\u0000${message?.id ?? ''}`;

  const [trackedContextKey, setTrackedContextKey] = useState(contextKey);
  const [trackedMessageKey, setTrackedMessageKey] = useState(messageKey);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const contextKeyRef = useRef(contextKey);
  const prevScopeRef = useRef(contextKey);
  contextKeyRef.current = contextKey;

  if (trackedContextKey !== contextKey) {
    setTrackedContextKey(contextKey);
    setTrackedMessageKey(messageKey);
    setConfirmDeleteOpen(false);
    setActionError(null);
  } else if (trackedMessageKey !== messageKey) {
    setTrackedMessageKey(messageKey);
    setConfirmDeleteOpen(false);
    setActionError(null);
  }

  useEffect(() => {
    if (prevScopeRef.current !== contextKey) {
      prevScopeRef.current = contextKey;
      if (visible) {
        onClose();
      }
    }
  }, [contextKey, onClose, visible]);

  const { isLocked: deleteLocked, run: runDelete } = useSubmitLock();
  const { isLocked: copyLocked, run: runCopy } = useSubmitLock();

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      setConfirmDeleteOpen(false);
    }
  }, [isNoPermission]);

  const validMessage =
    !isNoPermission &&
    message !== null &&
    message.conversationId === conversationId &&
    !isChatMessageDeleted(message)
      ? message
      : null;

  const synced = validMessage ? isMessageSynced(validMessage) : false;

  const showReactions = Boolean(
    validMessage &&
    synced &&
    !readOnly &&
    permissions.canReact &&
    onToggleReaction
  );
  const showReply = Boolean(
    validMessage &&
    synced &&
    !readOnly &&
    !composerBlocked &&
    permissions.canSend &&
    permissions.canReply &&
    onReply
  );
  const showCopy = Boolean(
    validMessage &&
    permissions.canCopy &&
    validMessage.content.trim().length > 0 &&
    onCopyText
  );
  const showDelete = Boolean(
    validMessage &&
    onDeleteMessage &&
    canDeleteChatMessage(validMessage, permissions)
  );
  const allowsSafety = Boolean(
    validMessage &&
    isServerConversation &&
    onSafetyAction &&
    chatMessageAllowsSafetyActions(validMessage, currentUserId)
  );
  const showReportMessage = allowsSafety && permissions.canReportMessage;
  const showReportSender = allowsSafety && permissions.canReportSender;
  const showBlockSender = allowsSafety && permissions.canBlockSender;

  const handleQuickReaction = useCallback(
    (emoji: string) => {
      if (!validMessage || !onToggleReaction) return;
      onClose();
      void onToggleReaction(validMessage, emoji);
    },
    [onClose, onToggleReaction, validMessage]
  );

  const handleReply = useCallback(() => {
    if (!validMessage || !onReply) return;
    onClose();
    onReply(validMessage);
  }, [onClose, onReply, validMessage]);

  const handleCopy = useCallback(() => {
    if (!validMessage || !onCopyText) return;
    const capturedContext = contextKeyRef.current;
    setActionError(null);
    runCopy(async () => {
      try {
        await onCopyText(validMessage);
        if (contextKeyRef.current === capturedContext) {
          onClose();
        }
      } catch {
        if (contextKeyRef.current === capturedContext) {
          setActionError(m.chatActionFailed);
        }
      }
    });
  }, [m.chatActionFailed, onClose, onCopyText, runCopy, validMessage]);

  const handleConfirmDelete = useCallback(() => {
    if (!validMessage || !onDeleteMessage) return;
    const capturedContext = contextKeyRef.current;
    setActionError(null);
    runDelete(async () => {
      try {
        await onDeleteMessage(validMessage);
        if (contextKeyRef.current === capturedContext) {
          setConfirmDeleteOpen(false);
          onClose();
        }
      } catch {
        if (contextKeyRef.current === capturedContext) {
          setConfirmDeleteOpen(false);
          setActionError(m.chatMessageDeleteFailed);
        }
      }
    });
  }, [
    m.chatMessageDeleteFailed,
    onClose,
    onDeleteMessage,
    runDelete,
    validMessage,
  ]);

  const handleSafety = useCallback(
    (action: ChatSafetyActionKind) => {
      if (!validMessage || !onSafetyAction) return;
      onClose();
      onSafetyAction(validMessage, action);
    },
    [onClose, onSafetyAction, validMessage]
  );

  const senderName = resolveChatMessageSenderName(
    validMessage,
    m.chatUnknownSender
  );

  const previewText = validMessage
    ? getMessagePreviewText(validMessage, m.chatMessageDeleted, (count) =>
        formatMessage(m.chatAttachmentCount, { count }, locale)
      )
    : '';

  const sheetTitle = isNoPermission
    ? m.chatTitle
    : validMessage
      ? senderName
      : m.chatTitle;

  const deleteDescription = previewText
    ? `${m.chatDeleteMessageConfirm}\n\n"${previewText}"`
    : m.chatDeleteMessageConfirm;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        title={sheetTitle}
        closeLabel={m.commonClose}
        dismissDisabled={deleteLocked}
        testID={testID}
      >
        {isNoPermission ? (
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.chatNoAccessTitle}
            description={m.chatNoAccessDescription}
            testID="chat-actions-no-permission"
          />
        ) : !validMessage ? (
          <EmptyState
            icon="chatbubble-ellipses-outline"
            tone="gray"
            title={m.chatMessageDeleted}
            testID="chat-actions-unavailable"
          />
        ) : (
          <View style={{ gap: theme.space['2'] }}>
            {previewText.length > 0 ? (
              <Text
                variant="body-sm"
                tone="muted"
                numberOfLines={2}
                style={{ marginBottom: theme.space['1'] }}
              >
                {previewText}
              </Text>
            ) : null}

            {actionError ? (
              <Banner
                tone="error"
                title={actionError}
                testID="chat-actions-error"
              />
            ) : null}

            {showReactions ? (
              <View
                style={[styles.reactionRow, { gap: theme.space['2'] }]}
                testID="chat-quick-reactions"
              >
                {CHAT_QUICK_REACTIONS.map((emoji) => {
                  const selected = Boolean(
                    currentUserId &&
                    (validMessage.reactions ?? []).some(
                      (r) =>
                        r.emoji === emoji && r.userIds.includes(currentUserId)
                    )
                  );
                  return (
                    <Pressable
                      key={emoji}
                      testID={`chat-quick-reaction-${emoji}`}
                      accessibilityRole="button"
                      accessibilityLabel={formatMessage(
                        m.chatReactWith,
                        { emoji },
                        locale
                      )}
                      accessibilityState={{ selected }}
                      onPress={() => handleQuickReaction(emoji)}
                      style={({ pressed }) => [
                        styles.reactionCircle,
                        {
                          backgroundColor: selected
                            ? theme.colors.accent
                            : theme.colors.surfaceSunken,
                          borderColor: selected
                            ? theme.colors.primary
                            : theme.colors.border,
                          borderRadius: theme.radius.full,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <Text variant="heading" accessible={false}>
                        {emoji}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {showReply ? (
              <ListRow
                title={m.chatReply}
                leadingIcon="arrow-undo-outline"
                onPress={handleReply}
                testID="chat-action-reply"
              />
            ) : null}

            {showCopy ? (
              <ListRow
                title={m.chatCopyText}
                leadingIcon="copy-outline"
                disabled={copyLocked}
                onPress={handleCopy}
                testID="chat-action-copy"
              />
            ) : null}

            {showDelete ? (
              <ListRow
                title={m.chatDeleteMessage}
                leadingIcon="trash-outline"
                leadingTone="destructive"
                destructive
                disabled={deleteLocked}
                onPress={() => setConfirmDeleteOpen(true)}
                testID="chat-action-delete"
              />
            ) : null}

            {showReportMessage ? (
              <ListRow
                title={m.chatSafetyReportMessage}
                leadingIcon="flag-outline"
                leadingTone="destructive"
                destructive
                onPress={() => handleSafety('reportMessage')}
                testID="chat-action-report-message"
              />
            ) : null}

            {showReportSender ? (
              <ListRow
                title={formatMessage(
                  m.chatSafetyReportUser,
                  { name: senderName },
                  locale
                )}
                leadingIcon="person-remove-outline"
                leadingTone="destructive"
                destructive
                onPress={() => handleSafety('reportSender')}
                testID="chat-action-report-sender"
              />
            ) : null}

            {showBlockSender ? (
              <ListRow
                title={formatMessage(
                  m.chatSafetyBlockUser,
                  { name: senderName },
                  locale
                )}
                leadingIcon="ban-outline"
                leadingTone="destructive"
                destructive
                onPress={() => handleSafety('blockSender')}
                testID="chat-action-block-sender"
              />
            ) : null}
          </View>
        )}
      </Sheet>

      <Dialog
        visible={visible && !isNoPermission && confirmDeleteOpen && showDelete}
        title={m.chatDeleteMessage}
        description={deleteDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
        testID="chat-delete-confirm-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  reactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  reactionCircle: {
    width: 48,
    height: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
