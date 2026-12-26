import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BackHandler,
  FlatList,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatFullScreenMediaModal } from './ChatFullScreenMediaModal';
import { ChatMessageActionsSheet } from './ChatMessageActionsSheet';
import { ChatMessageComposer } from './ChatMessageComposer';
import { ChatRichMessageItem } from './ChatRichMessageItem';
import {
  applyReactionChange,
  canDeleteChatMessage,
  chatMessageAllowsSafetyActions,
  isChatMessageDeleted,
  isMessageSynced,
  isReplyValidForConversation,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatRichMessage,
  type ChatSafetyActionKind,
  type ChatSendPayload,
} from './messageTypes';

export interface ChatMessageThreadPanelProps {
  scopeKey: string;
  conversationId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  title: string;
  subtitle?: string;
  currentUserId?: string | null;
  showSenderName?: boolean;
  isServerConversation?: boolean;
  readOnly?: boolean;
  composerBlocked?: boolean;
  typingEnabled?: boolean;
  /** Ordered newest-first for inverted FlatList rendering. */
  messages: readonly ChatRichMessage[];
  permissions: ChatMessagePermissions;
  pendingAttachments?: readonly ChatAttachmentItemData[];
  uploadingAttachment?: boolean;
  sending?: boolean;
  hasOlderMessages?: boolean;
  loadingOlder?: boolean;
  mediaStatus?: ScreenStatus;
  onLoadOlder?: () => void;
  onSendMessage: (payload: ChatSendPayload) => void | Promise<void>;
  onTypingChanged?: (text: string) => void;
  onTypingStopped?: () => void;
  onToggleReaction?: (
    message: ChatRichMessage,
    emoji: string,
    present: boolean
  ) => void | Promise<void>;
  onDeleteMessage?: (message: ChatRichMessage) => void | Promise<void>;
  onCopyText?: (message: ChatRichMessage) => void | Promise<void>;
  onSafetyAction?: (
    message: ChatRichMessage,
    action: ChatSafetyActionKind
  ) => void;
  onRetryMessage?: (messageId: string) => void;
  onPickFile?: () => void | Promise<void>;
  onPickMedia?: () => void | Promise<void>;
  onRemoveAttachment?: (attachmentId: string) => void;
  onRetryAttachment?: (attachmentId: string) => void;
  onOpenAttachment?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void | Promise<void>;
  onRetryMedia?: () => void;
  onToggleVideoPlayback?: (playing: boolean) => void;
  onRetry?: () => void;
  onBack?: () => void;
  headerRight?: React.ReactNode;
}

const keyExtractor = (item: ChatRichMessage) => item.id;

export function ChatMessageThreadPanel({
  scopeKey,
  conversationId,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  title,
  subtitle,
  currentUserId = null,
  showSenderName = true,
  isServerConversation = true,
  readOnly = false,
  composerBlocked = false,
  typingEnabled = true,
  messages,
  permissions,
  pendingAttachments = [],
  uploadingAttachment = false,
  sending = false,
  hasOlderMessages = false,
  loadingOlder = false,
  mediaStatus = 'ready',
  onLoadOlder,
  onSendMessage,
  onTypingChanged,
  onTypingStopped,
  onToggleReaction,
  onDeleteMessage,
  onCopyText,
  onSafetyAction,
  onRetryMessage,
  onPickFile,
  onPickMedia,
  onRemoveAttachment,
  onRetryAttachment,
  onOpenAttachment,
  onRetryMedia,
  onToggleVideoPlayback,
  onRetry,
  onBack,
  headerRight,
}: ChatMessageThreadPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const [trackedContextKey, setTrackedContextKey] = useState(contextKey);
  const [replyToMessageId, setReplyToMessageId] = useState<string | null>(null);
  const [activeActionsMessageId, setActiveActionsMessageId] = useState<
    string | null
  >(null);
  const [activeMedia, setActiveMedia] = useState<ChatAttachmentItemData | null>(
    null
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [optimisticReactions, setOptimisticReactions] = useState<
    Record<string, boolean>
  >({});
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);

  const listRef = useRef<FlatList<ChatRichMessage>>(null);
  const contextKeyRef = useRef(contextKey);
  const opSeqRef = useRef(0);
  const latestReactionOpRef = useRef<Map<string, number>>(new Map());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  contextKeyRef.current = contextKey;

  if (trackedContextKey !== contextKey) {
    setTrackedContextKey(contextKey);
    setReplyToMessageId(null);
    setActiveActionsMessageId(null);
    setActiveMedia(null);
    setHighlightedMessageId(null);
    setOptimisticReactions({});
    setInlineError(null);
    setHasUnsavedDraft(false);
    setLeaveConfirmOpen(false);
  }

  useEffect(() => {
    latestReactionOpRef.current.clear();
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
  }, [contextKey]);

  useEffect(
    () => () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    },
    []
  );

  const handleRequestBack = useCallback(() => {
    if (!onBack) return;
    if (hasUnsavedDraft && status !== 'no-permission') {
      setLeaveConfirmOpen(true);
      return;
    }
    onBack();
  }, [hasUnsavedDraft, onBack, status]);

  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (hasUnsavedDraft && status !== 'no-permission') {
        setLeaveConfirmOpen(true);
        return true;
      }
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [hasUnsavedDraft, onBack, status]);

  const scopedMessages = useMemo(
    () => messages.filter((msg) => msg.conversationId === conversationId),
    [conversationId, messages]
  );

  const displayMessages = useMemo(() => {
    const entries = Object.entries(optimisticReactions);
    if (entries.length === 0 || !currentUserId) return scopedMessages;
    return scopedMessages.map((msg) => {
      let nextReactions = msg.reactions ?? [];
      let changed = false;
      for (const [key, desiredPresent] of entries) {
        const sep = key.indexOf('\u0000');
        const msgId = key.slice(0, sep);
        const emoji = key.slice(sep + 1);
        if (msgId === msg.id) {
          nextReactions = applyReactionChange(
            nextReactions,
            emoji,
            currentUserId,
            desiredPresent
          );
          changed = true;
        }
      }
      return changed ? { ...msg, reactions: nextReactions } : msg;
    });
  }, [currentUserId, optimisticReactions, scopedMessages]);

  const messagesById = useMemo(() => {
    const map = new Map<string, ChatRichMessage>();
    for (const msg of displayMessages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [displayMessages]);

  const activeReplyTarget = useMemo(() => {
    if (!replyToMessageId) return null;
    const candidate = messagesById.get(replyToMessageId) ?? null;
    return isReplyValidForConversation(candidate, conversationId)
      ? candidate
      : null;
  }, [conversationId, messagesById, replyToMessageId]);

  const activeActionsMessage = useMemo(() => {
    if (!activeActionsMessageId) return null;
    const found = messagesById.get(activeActionsMessageId) ?? null;
    if (!found || isChatMessageDeleted(found)) return null;
    return found;
  }, [activeActionsMessageId, messagesById]);

  const hasActionsForMessage = useCallback(
    (msg: ChatRichMessage): boolean => {
      if (isChatMessageDeleted(msg) || msg.streaming || msg.kind === 'system') {
        return false;
      }
      const synced = isMessageSynced(msg);
      const canReact =
        synced &&
        !readOnly &&
        permissions.canReact &&
        Boolean(onToggleReaction);
      const canReply =
        synced &&
        !readOnly &&
        !composerBlocked &&
        permissions.canSend &&
        permissions.canReply;
      const canCopy =
        permissions.canCopy &&
        msg.content.trim().length > 0 &&
        Boolean(onCopyText);
      const canDelete =
        Boolean(onDeleteMessage) && canDeleteChatMessage(msg, permissions);
      const allowsSafety =
        isServerConversation &&
        Boolean(onSafetyAction) &&
        chatMessageAllowsSafetyActions(msg, currentUserId) &&
        (permissions.canReportMessage ||
          permissions.canReportSender ||
          permissions.canBlockSender);
      return canReact || canReply || canCopy || canDelete || allowsSafety;
    },
    [
      composerBlocked,
      currentUserId,
      isServerConversation,
      onCopyText,
      onDeleteMessage,
      onSafetyAction,
      onToggleReaction,
      permissions,
      readOnly,
    ]
  );

  const handleToggleReaction = useCallback(
    async (message: ChatRichMessage, emoji: string) => {
      if (
        !permissions.canReact ||
        readOnly ||
        !onToggleReaction ||
        !currentUserId ||
        isChatMessageDeleted(message) ||
        !isMessageSynced(message)
      ) {
        return;
      }

      const currentMsg = messagesById.get(message.id) ?? message;
      const currentlyReacted = (currentMsg.reactions ?? []).some(
        (r) => r.emoji === emoji && r.userIds.includes(currentUserId)
      );
      const desiredPresent = !currentlyReacted;
      const opKey = `${message.id}\u0000${emoji}`;
      const capturedContext = contextKeyRef.current;

      opSeqRef.current += 1;
      const opId = opSeqRef.current;
      latestReactionOpRef.current.set(opKey, opId);
      setInlineError(null);
      setOptimisticReactions((prev) => ({ ...prev, [opKey]: desiredPresent }));

      try {
        await onToggleReaction(currentMsg, emoji, desiredPresent);
        if (
          contextKeyRef.current !== capturedContext ||
          latestReactionOpRef.current.get(opKey) !== opId
        ) {
          return;
        }
        latestReactionOpRef.current.delete(opKey);
        setOptimisticReactions((prev) => {
          const next = { ...prev };
          delete next[opKey];
          return next;
        });
      } catch {
        if (
          contextKeyRef.current !== capturedContext ||
          latestReactionOpRef.current.get(opKey) !== opId
        ) {
          return;
        }
        latestReactionOpRef.current.delete(opKey);
        setOptimisticReactions((prev) => {
          const next = { ...prev };
          delete next[opKey];
          return next;
        });
        setInlineError(m.chatReactionFailed);
      }
    },
    [
      currentUserId,
      m.chatReactionFailed,
      messagesById,
      onToggleReaction,
      permissions.canReact,
      readOnly,
    ]
  );

  const handleStartReply = useCallback(
    (message: ChatRichMessage) => {
      if (
        !permissions.canSend ||
        !permissions.canReply ||
        readOnly ||
        composerBlocked ||
        !isReplyValidForConversation(message, conversationId)
      ) {
        return;
      }
      setReplyToMessageId(message.id);
    },
    [
      composerBlocked,
      conversationId,
      permissions.canReply,
      permissions.canSend,
      readOnly,
    ]
  );

  const handleDeleteMessage = useCallback(
    async (message: ChatRichMessage) => {
      if (!onDeleteMessage || !canDeleteChatMessage(message, permissions)) {
        return;
      }
      const capturedContext = contextKeyRef.current;
      await onDeleteMessage(message);
      if (contextKeyRef.current !== capturedContext) return;
      setReplyToMessageId((prev) => (prev === message.id ? null : prev));
    },
    [onDeleteMessage, permissions]
  );

  const handleJumpToReply = useCallback(
    (parentId: string) => {
      const index = displayMessages.findIndex((msg) => msg.id === parentId);
      if (index >= 0) {
        try {
          listRef.current?.scrollToIndex({
            index,
            animated: true,
            viewPosition: 0.4,
          });
        } catch {
          // FlatList may not have measured the target item yet.
        }
      }
      setHighlightedMessageId(parentId);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
      }, 1400);
    },
    [displayMessages]
  );

  const handleOpenActions = useCallback((message: ChatRichMessage) => {
    setActiveActionsMessageId(message.id);
  }, []);

  const handlePreviewMedia = useCallback(
    (attachment: ChatAttachmentItemData) => {
      if (!permissions.canOpenAttachments) return;
      setActiveMedia(attachment);
    },
    [permissions.canOpenAttachments]
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ChatRichMessage>) => {
      const replyParent = item.replyToMessageId
        ? (messagesById.get(item.replyToMessageId) ?? null)
        : null;
      return (
        <ChatRichMessageItem
          message={item}
          currentUserId={currentUserId}
          showSenderName={showSenderName}
          replyParent={replyParent}
          highlighted={highlightedMessageId === item.id}
          readOnly={readOnly}
          canOpenActions={hasActionsForMessage(item)}
          permissions={permissions}
          onJumpToReply={handleJumpToReply}
          onOpenActions={handleOpenActions}
          onToggleReaction={(msg, emoji) => {
            void handleToggleReaction(msg, emoji);
          }}
          onRetryMessage={onRetryMessage}
          onPreviewMedia={handlePreviewMedia}
          onOpenAttachment={onOpenAttachment}
          onRetryAttachment={onRetryAttachment}
          locale={locale}
        />
      );
    },
    [
      currentUserId,
      handleJumpToReply,
      handleOpenActions,
      handlePreviewMedia,
      handleToggleReaction,
      hasActionsForMessage,
      highlightedMessageId,
      locale,
      messagesById,
      onOpenAttachment,
      onRetryAttachment,
      onRetryMessage,
      permissions,
      readOnly,
      showSenderName,
    ]
  );

  const listFooter = useMemo(() => {
    if (!hasOlderMessages || !onLoadOlder) return null;
    return (
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['3'],
        }}
      >
        <Button
          label={m.chatLoadOlderMessages}
          variant="outline"
          loading={loadingOlder}
          disabled={loadingOlder}
          onPress={onLoadOlder}
          fullWidth
          testID="chat-load-older"
        />
      </View>
    );
  }, [
    hasOlderMessages,
    loadingOlder,
    m.chatLoadOlderMessages,
    onLoadOlder,
    theme.mobile.gutter,
    theme.space,
  ]);

  const listContentStyle = useMemo(
    () => ({ paddingVertical: theme.space['2'] }),
    [theme.space]
  );

  const isNoPermission = status === 'no-permission';
  const effectiveStatus: ScreenStatus =
    status === 'ready' && displayMessages.length === 0 ? 'empty' : status;
  const screenTitle = isNoPermission
    ? m.chatTitle
    : title.trim() || m.chatUntitled;

  return (
    <Screen
      title={screenTitle}
      subtitle={isNoPermission ? undefined : subtitle}
      onBack={onBack ? handleRequestBack : undefined}
      backLabel={m.navBack}
      headerRight={isNoPermission ? undefined : headerRight}
      testID="chat-message-thread-screen"
    >
      {inlineError && !isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['2'],
          }}
        >
          <Banner
            tone="error"
            title={inlineError}
            testID="chat-thread-action-error"
          />
        </View>
      ) : null}

      <View style={styles.flex}>
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={displayMessages.length > 0}
          errorBanner={isNoPermission ? null : errorBanner}
          emptyIcon="chatbubble-ellipses-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.chatNoMessagesTitle,
            emptyDescription: m.chatNoMessagesDescription,
            errorTitle: m.chatMessagesLoadError,
            retryLabel: m.chatRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.chatNoAccessTitle,
            noPermissionDescription: m.chatNoAccessDescription,
          }}
        >
          <FlatList
            ref={listRef}
            data={displayMessages}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            inverted
            ListFooterComponent={listFooter}
            contentContainerStyle={listContentStyle}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
            windowSize={9}
            keyboardDismissMode="on-drag"
          />
        </ScreenStateGate>
      </View>

      {!isNoPermission ? (
        <ChatMessageComposer
          scopeKey={scopeKey}
          conversationId={conversationId}
          permissions={permissions}
          replyTo={activeReplyTarget}
          pendingAttachments={pendingAttachments}
          sending={sending}
          uploadingAttachment={uploadingAttachment}
          readOnly={readOnly}
          composerBlocked={composerBlocked}
          typingEnabled={typingEnabled}
          onSendMessage={onSendMessage}
          onCancelReply={() => setReplyToMessageId(null)}
          onPickFile={onPickFile}
          onPickMedia={onPickMedia}
          onRemoveAttachment={onRemoveAttachment}
          onRetryAttachment={onRetryAttachment}
          onDraftStateChange={setHasUnsavedDraft}
          onTypingChanged={onTypingChanged}
          onTypingStopped={onTypingStopped}
          locale={locale}
        />
      ) : null}

      {!isNoPermission ? (
        <ChatMessageActionsSheet
          scopeKey={scopeKey}
          conversationId={conversationId}
          visible={activeActionsMessage !== null}
          message={activeActionsMessage}
          currentUserId={currentUserId}
          isServerConversation={isServerConversation}
          readOnly={readOnly}
          composerBlocked={composerBlocked}
          permissions={permissions}
          onClose={() => setActiveActionsMessageId(null)}
          onToggleReaction={onToggleReaction ? handleToggleReaction : undefined}
          onReply={handleStartReply}
          onCopyText={onCopyText}
          onDeleteMessage={onDeleteMessage ? handleDeleteMessage : undefined}
          onSafetyAction={onSafetyAction}
          locale={locale}
        />
      ) : null}

      {!isNoPermission ? (
        <ChatFullScreenMediaModal
          scopeKey={scopeKey}
          conversationId={conversationId}
          visible={activeMedia !== null}
          attachment={activeMedia}
          status={mediaStatus}
          offline={offline}
          onClose={() => setActiveMedia(null)}
          onRetry={onRetryMedia}
          onToggleVideoPlayback={onToggleVideoPlayback}
          locale={locale}
        />
      ) : null}

      <Dialog
        visible={leaveConfirmOpen && !isNoPermission}
        title={m.chatDiscardDraftConfirm}
        description={m.chatDiscardDraftDescription}
        confirmLabel={m.chatDiscardDraftLeave}
        cancelLabel={m.chatDiscardDraftStay}
        destructive
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          onBack?.();
        }}
        onCancel={() => setLeaveConfirmOpen(false)}
        testID="chat-discard-draft-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
});
