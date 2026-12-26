import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  IconButton,
  ListRow,
  Sheet,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { ChatPendingAttachmentsStrip } from './ChatAttachmentViews';
import { ChatReplyQuote } from './ChatReplyQuote';
import {
  CHAT_MESSAGE_CONTENT_MAX_LENGTH,
  CHAT_MESSAGE_MAX_ATTACHMENTS,
  createChatClientRequestId,
  isReplyValidForConversation,
  toChatAttachmentDraft,
  type ChatAttachmentDraft,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatRichMessage,
  type ChatSendPayload,
} from './messageTypes';

export interface ChatMessageComposerProps {
  scopeKey: string;
  conversationId: string;
  permissions: Pick<
    ChatMessagePermissions,
    'canSend' | 'canAttachFiles' | 'canAttachMedia'
  >;
  replyTo?: ChatRichMessage | null;
  pendingAttachments?: readonly ChatAttachmentItemData[];
  sending?: boolean;
  uploadingAttachment?: boolean;
  readOnly?: boolean;
  composerBlocked?: boolean;
  /** When false, neither `onTypingChanged` nor `onTypingStopped` is invoked. */
  typingEnabled?: boolean;
  onSendMessage: (payload: ChatSendPayload) => void | Promise<void>;
  onCancelReply?: () => void;
  onPickFile?: () => void | Promise<void>;
  onPickMedia?: () => void | Promise<void>;
  onRemoveAttachment?: (attachmentId: string) => void;
  onRetryAttachment?: (attachmentId: string) => void;
  onDraftStateChange?: (hasUnsavedDraft: boolean) => void;
  onTypingChanged?: (text: string) => void;
  onTypingStopped?: () => void;
  locale?: Locale;
}

export function ChatMessageComposer(props: ChatMessageComposerProps) {
  const contextKey = `${props.scopeKey}\u0000${props.conversationId}`;
  return <ChatMessageComposerInner key={contextKey} {...props} />;
}

function ChatMessageComposerInner({
  scopeKey,
  conversationId,
  permissions,
  replyTo = null,
  pendingAttachments = [],
  sending = false,
  uploadingAttachment = false,
  readOnly = false,
  composerBlocked = false,
  typingEnabled = true,
  onSendMessage,
  onCancelReply,
  onPickFile,
  onPickMedia,
  onRemoveAttachment,
  onRetryAttachment,
  onDraftStateChange,
  onTypingChanged,
  onTypingStopped,
  locale = 'en',
}: ChatMessageComposerProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const [draft, setDraft] = useState('');
  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const canUseComposer = !readOnly && permissions.canSend && !composerBlocked;
  const canPublishTyping = typingEnabled && canUseComposer;

  const mountedRef = useRef(true);
  const contextKeyRef = useRef(contextKey);
  const draftRef = useRef(draft);
  const typingActiveRef = useRef(false);
  const failedSendRef = useRef<{
    fingerprint: string;
    clientRequestId: string;
  } | null>(null);
  const canPublishTypingRef = useRef(canPublishTyping);
  const onTypingStoppedRef = useRef(onTypingStopped);
  const onDraftStateChangeRef = useRef(onDraftStateChange);

  contextKeyRef.current = contextKey;
  draftRef.current = draft;
  canPublishTypingRef.current = canPublishTyping;
  onTypingStoppedRef.current = onTypingStopped;
  onDraftStateChangeRef.current = onDraftStateChange;

  useEffect(() => {
    if (!canPublishTyping) {
      typingActiveRef.current = false;
    }
  }, [canPublishTyping]);

  useEffect(() => {
    mountedRef.current = true;
    const keyboardSub =
      typeof Keyboard?.addListener === 'function'
        ? Keyboard.addListener('keyboardDidHide', () => {
            if (canPublishTypingRef.current && typingActiveRef.current) {
              typingActiveRef.current = false;
              onTypingStoppedRef.current?.();
            }
          })
        : null;
    return () => {
      mountedRef.current = false;
      keyboardSub?.remove();
      if (canPublishTypingRef.current && typingActiveRef.current) {
        typingActiveRef.current = false;
        onTypingStoppedRef.current?.();
      }
      onDraftStateChangeRef.current?.(false);
    };
  }, []);

  const validReplyTo = isReplyValidForConversation(replyTo, conversationId)
    ? replyTo
    : null;

  const hasUnsavedDraft =
    canUseComposer &&
    (draft.trim().length > 0 || pendingAttachments.length > 0);

  useEffect(() => {
    onDraftStateChange?.(hasUnsavedDraft);
  }, [hasUnsavedDraft, onDraftStateChange]);

  const { isLocked, run } = useSubmitLock({ locked: sending });

  const hasUploadingAttachment = pendingAttachments.some(
    (item) => item.status === 'uploading'
  );
  const busy = isLocked || uploadingAttachment || hasUploadingAttachment;
  const canSubmit =
    !busy && (draft.trim().length > 0 || pendingAttachments.length > 0);

  const contentTooLong = draft.trim().length > CHAT_MESSAGE_CONTENT_MAX_LENGTH;
  const contentLimitError = contentTooLong
    ? formatMessage(
        m.chatTextLimitExceeded,
        { limit: CHAT_MESSAGE_CONTENT_MAX_LENGTH },
        locale
      )
    : undefined;

  const showAttachFiles = permissions.canAttachFiles && Boolean(onPickFile);
  const showAttachMedia = permissions.canAttachMedia && Boolean(onPickMedia);
  const showAttachButton = showAttachFiles || showAttachMedia;

  const handleChangeText = useCallback(
    (next: string) => {
      const changed = next !== draftRef.current;
      draftRef.current = next;
      setDraft(next);
      if (composerError) setComposerError(null);
      if (changed && canPublishTyping) {
        typingActiveRef.current = next.trim().length > 0;
        onTypingChanged?.(next);
      }
    },
    [canPublishTyping, composerError, onTypingChanged]
  );

  const handleSend = useCallback(() => {
    if (!canSubmit || !canUseComposer) return;
    const trimmed = draftRef.current.trim();
    if (trimmed.length > CHAT_MESSAGE_CONTENT_MAX_LENGTH) {
      setComposerError(
        formatMessage(
          m.chatTextLimitExceeded,
          { limit: CHAT_MESSAGE_CONTENT_MAX_LENGTH },
          locale
        )
      );
      return;
    }

    if (pendingAttachments.length > CHAT_MESSAGE_MAX_ATTACHMENTS) {
      setComposerError(
        formatMessage(
          m.chatAttachmentLimitExceeded,
          { limit: CHAT_MESSAGE_MAX_ATTACHMENTS },
          locale
        )
      );
      return;
    }

    const wireAttachments: ChatAttachmentDraft[] = [];
    for (const item of pendingAttachments) {
      const converted = toChatAttachmentDraft(item);
      if (!converted) {
        setComposerError(
          formatMessage(
            m.chatAttachmentUploadIncomplete,
            { name: item.filename },
            locale
          )
        );
        return;
      }
      wireAttachments.push(converted);
    }

    const capturedContext = contextKeyRef.current;
    const message = {
      content: trimmed,
      kind: 'user' as const,
      ...(validReplyTo ? { replyToMessageId: validReplyTo.id } : {}),
      ...(wireAttachments.length > 0 ? { attachments: wireAttachments } : {}),
    };
    // A failed answer doesn't prove that the message wasn't stored. Sending the
    // same message again keeps its id, so the server can recognise it.
    const fingerprint = JSON.stringify([capturedContext, message]);
    const clientRequestId =
      failedSendRef.current?.fingerprint === fingerprint
        ? failedSendRef.current.clientRequestId
        : createChatClientRequestId();
    failedSendRef.current = { fingerprint, clientRequestId };
    const payload: ChatSendPayload = { ...message, clientRequestId };

    if (canPublishTyping && typingActiveRef.current) {
      typingActiveRef.current = false;
      onTypingStopped?.();
    }

    setComposerError(null);
    run(async () => {
      try {
        await onSendMessage(payload);
        failedSendRef.current = null;
        if (!mountedRef.current || contextKeyRef.current !== capturedContext) {
          return;
        }
        setDraft((current) => (current.trim() === trimmed ? '' : current));
        if (validReplyTo) {
          onCancelReply?.();
        }
      } catch {
        if (!mountedRef.current || contextKeyRef.current !== capturedContext) {
          return;
        }
        // Keep typed text, chosen attachments, and reply target on failure.
        setComposerError(m.chatActionFailed);
      }
    });
  }, [
    canPublishTyping,
    canSubmit,
    canUseComposer,
    locale,
    m.chatActionFailed,
    m.chatAttachmentLimitExceeded,
    m.chatAttachmentUploadIncomplete,
    m.chatTextLimitExceeded,
    onCancelReply,
    onSendMessage,
    onTypingStopped,
    pendingAttachments,
    run,
    validReplyTo,
  ]);

  const handlePickFile = useCallback(() => {
    if (!onPickFile) return;
    setAttachSheetOpen(false);
    if (pendingAttachments.length >= CHAT_MESSAGE_MAX_ATTACHMENTS) {
      setComposerError(
        formatMessage(
          m.chatAttachmentLimitExceeded,
          { limit: CHAT_MESSAGE_MAX_ATTACHMENTS },
          locale
        )
      );
      return;
    }
    const capturedContext = contextKeyRef.current;
    setComposerError(null);
    Promise.resolve()
      .then(() => onPickFile())
      .catch(() => {
        if (mountedRef.current && contextKeyRef.current === capturedContext) {
          setComposerError(m.chatActionFailed);
        }
      });
  }, [
    locale,
    m.chatActionFailed,
    m.chatAttachmentLimitExceeded,
    onPickFile,
    pendingAttachments.length,
  ]);

  const handlePickMedia = useCallback(() => {
    if (!onPickMedia) return;
    setAttachSheetOpen(false);
    if (pendingAttachments.length >= CHAT_MESSAGE_MAX_ATTACHMENTS) {
      setComposerError(
        formatMessage(
          m.chatAttachmentLimitExceeded,
          { limit: CHAT_MESSAGE_MAX_ATTACHMENTS },
          locale
        )
      );
      return;
    }
    const capturedContext = contextKeyRef.current;
    setComposerError(null);
    Promise.resolve()
      .then(() => onPickMedia())
      .catch(() => {
        if (mountedRef.current && contextKeyRef.current === capturedContext) {
          setComposerError(m.assistantGalleryPickError);
        }
      });
  }, [
    locale,
    m.assistantGalleryPickError,
    m.chatAttachmentLimitExceeded,
    onPickMedia,
    pendingAttachments.length,
  ]);

  if (readOnly || !permissions.canSend) {
    return null;
  }

  if (composerBlocked) {
    return (
      <View
        testID="chat-composer-blocked"
        style={[
          styles.blockedContainer,
          {
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.surfaceSunken,
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['2'],
          },
        ]}
      >
        <Ionicons
          name="ban-outline"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
        <Text variant="body-sm" tone="muted" style={styles.flex}>
          {m.chatSafetyCannotMessage}
        </Text>
      </View>
    );
  }

  return (
    <View
      testID="chat-message-composer"
      style={[
        styles.wrapper,
        {
          borderTopColor: theme.colors.border,
          backgroundColor: theme.colors.background,
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      {composerError ? (
        <Banner
          tone="error"
          title={composerError}
          testID="chat-composer-error"
        />
      ) : null}

      {validReplyTo ? (
        <ChatReplyQuote
          parent={validReplyTo}
          draft
          onCancel={onCancelReply}
          locale={locale}
        />
      ) : null}

      <ChatPendingAttachmentsStrip
        attachments={pendingAttachments}
        onRemove={onRemoveAttachment}
        onRetry={onRetryAttachment}
        disabled={isLocked}
        locale={locale}
      />

      <View style={[styles.row, { gap: theme.space['2'] }]}>
        {showAttachButton ? (
          <IconButton
            icon="attach-outline"
            variant="surface"
            accessibilityLabel={m.chatAttach}
            disabled={busy}
            onPress={() => setAttachSheetOpen(true)}
            testID="chat-composer-attach"
          />
        ) : null}
        <View style={styles.flex}>
          <TextField
            value={draft}
            onChangeText={handleChangeText}
            placeholder={m.chatMessagePlaceholder}
            errorText={contentLimitError}
            editable={!isLocked}
            returnKeyType="send"
            onSubmitEditing={handleSend}
            testID="chat-composer-input"
          />
        </View>
        <Button
          label={m.chatSendAction}
          accessibilityLabel={m.assistantSendAction}
          loading={isLocked}
          disabled={!canSubmit}
          onPress={handleSend}
          testID="chat-composer-send"
        />
      </View>

      <Sheet
        visible={attachSheetOpen}
        onClose={() => setAttachSheetOpen(false)}
        title={m.chatAttach}
        closeLabel={m.commonClose}
        testID="chat-attach-sheet"
      >
        <View style={{ gap: theme.space['1'] }}>
          {showAttachFiles ? (
            <ListRow
              title={m.assistantAttachFilesAction}
              leadingIcon="attach-outline"
              onPress={handlePickFile}
              testID="chat-attach-files"
            />
          ) : null}
          {showAttachMedia ? (
            <ListRow
              title={m.assistantAttachGalleryMediaAction}
              leadingIcon="image-outline"
              onPress={handlePickMedia}
              testID="chat-attach-media"
            />
          ) : null}
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  wrapper: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  blockedContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
