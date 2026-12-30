import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';
import { computeChatSeenReceipt } from './chatReadReceipts';
import {
  applyJumpToNewestTap,
  applyScrollOffset,
  createInitialThreadScrollState,
  reconcileThreadListUpdate,
} from './chatScrollState';
import {
  buildChatThreadRows,
  resolveSafeTimeZone,
  resolveViewerLastReadAt,
  toInvertedThreadRows,
} from './chatThreadTimeline';
import {
  applyReactionChange,
  canDeleteChatMessage,
  chatMessageAllowsSafetyActions,
  getAttachmentKind,
  isChatMessageDeleted,
  isMessageSynced,
  isReplyValidForConversation,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatSafetyActionKind,
} from './messageTypes';
import {
  filterVisibleMessages,
  isServerConversationId,
  toBlockedIdSet,
} from './peopleSafety';
import type {
  ChatOpenLinkHandler,
  ChatThreadConversation,
  ChatThreadMessage,
  ChatThreadRow,
} from './threadTypes';

export interface UseChatThreadStateParams {
  readonly scopeKey: string;
  readonly conversationId: string;
  readonly status: ScreenStatus;
  readonly conversation: ChatThreadConversation | null;
  readonly currentUserId: string | null;
  readonly timeZone?: string | null;
  readonly now?: Date;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  readonly messages: readonly ChatThreadMessage[];
  readonly streamingAssistantText: string;
  readonly streamingSenderName?: string;
  readonly permissions: ChatMessagePermissions;
  readonly readOnly: boolean;
  readonly composerBlocked: boolean;
  readonly reducedMotion: boolean;
  readonly locale: Locale;
  readonly onOpenLink?: ChatOpenLinkHandler;
  readonly onToggleReaction?: (
    message: ChatThreadMessage,
    emoji: string,
    present: boolean
  ) => void | Promise<void>;
  readonly onDeleteMessage?: (
    message: ChatThreadMessage
  ) => void | Promise<void>;
  readonly onCopyText?: (message: ChatThreadMessage) => void | Promise<void>;
  readonly onSafetyAction?: (
    message: ChatThreadMessage,
    action: ChatSafetyActionKind
  ) => void;
  readonly onBack?: () => void;
}

export function useChatThreadState({
  scopeKey,
  conversationId,
  status,
  conversation,
  currentUserId,
  timeZone,
  now,
  blockedUserIds,
  messages,
  streamingAssistantText,
  streamingSenderName,
  permissions,
  readOnly,
  composerBlocked,
  reducedMotion,
  locale,
  onOpenLink,
  onToggleReaction,
  onDeleteMessage,
  onCopyText,
  onSafetyAction,
  onBack,
}: UseChatThreadStateParams) {
  const m = getMessages(locale);
  const resolvedTz = useMemo(() => resolveSafeTimeZone(timeZone), [timeZone]);
  const blockedSet = useMemo(
    () => toBlockedIdSet(blockedUserIds),
    [blockedUserIds]
  );

  const contextKey = `${scopeKey}\u0000${conversationId}`;
  const [trackedContextKey, setTrackedContextKey] = useState(contextKey);
  const [scrollState, setScrollState] = useState(() =>
    createInitialThreadScrollState()
  );
  const [replyToMessageId, setReplyToMessageId] = useState<string | null>(null);
  const [activeActionsMessageId, setActiveActionsMessageId] = useState<
    string | null
  >(null);
  const [activeImageMedia, setActiveImageMedia] =
    useState<ChatAttachmentItemData | null>(null);
  const [activeVideoMedia, setActiveVideoMedia] =
    useState<ChatAttachmentItemData | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [optimisticReactions, setOptimisticReactions] = useState<
    Record<string, boolean>
  >({});
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);

  const listRef = useRef<FlatList<ChatThreadRow>>(null);
  const contextKeyRef = useRef(contextKey);
  const scrollStateRef = useRef(scrollState);
  const opSeqRef = useRef(0);
  const latestReactionOpRef = useRef<Map<string, number>>(new Map());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  contextKeyRef.current = contextKey;

  if (trackedContextKey !== contextKey) {
    const initialScroll = createInitialThreadScrollState();
    scrollStateRef.current = initialScroll;
    setTrackedContextKey(contextKey);
    setScrollState(initialScroll);
    setReplyToMessageId(null);
    setActiveActionsMessageId(null);
    setActiveImageMedia(null);
    setActiveVideoMedia(null);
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
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    []
  );

  const isNoPermission = status === 'no-permission';
  const isReadOnly = readOnly || Boolean(conversation?.isReadOnlyAgent);
  const isServerConv = isServerConversationId(conversationId);

  const handleRequestBack = useCallback(() => {
    if (!onBack) return;
    if (hasUnsavedDraft && !isNoPermission) {
      setLeaveConfirmOpen(true);
      return;
    }
    onBack();
  }, [hasUnsavedDraft, isNoPermission, onBack]);

  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (hasUnsavedDraft && !isNoPermission) {
        setLeaveConfirmOpen(true);
        return true;
      }
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [hasUnsavedDraft, isNoPermission, onBack]);

  const scopedVisibleNewestFirst = useMemo(() => {
    const scoped = messages
      .filter((msg) => msg.conversationId === conversationId)
      .map((msg) =>
        msg.deletedAt != null && !msg.deleted ? { ...msg, deleted: true } : msg
      );
    const filtered = filterVisibleMessages(scoped, blockedSet);
    const entries = Object.entries(optimisticReactions);
    if (entries.length === 0 || !currentUserId) return filtered;
    return filtered.map((msg) => {
      if (isChatMessageDeleted(msg)) return msg;
      let nextReactions = msg.reactions ?? [];
      let changed = false;
      for (const [key, desired] of entries) {
        const sep = key.indexOf('\u0000');
        if (key.slice(0, sep) === msg.id) {
          nextReactions = applyReactionChange(
            nextReactions,
            key.slice(sep + 1),
            currentUserId,
            desired
          );
          changed = true;
        }
      }
      return changed ? { ...msg, reactions: nextReactions } : msg;
    });
  }, [
    blockedSet,
    conversationId,
    currentUserId,
    messages,
    optimisticReactions,
  ]);

  const chronologicalMessages = useMemo(
    () => [...scopedVisibleNewestFirst].reverse(),
    [scopedVisibleNewestFirst]
  );

  const messagesById = useMemo(() => {
    const map = new Map<string, ChatThreadMessage>();
    for (const msg of scopedVisibleNewestFirst) map.set(msg.id, msg);
    return map;
  }, [scopedVisibleNewestFirst]);

  const viewerLastReadAt = useMemo(
    () => resolveViewerLastReadAt(conversation, currentUserId),
    [conversation, currentUserId]
  );

  const invertedRows = useMemo(() => {
    const chronologicalRows = buildChatThreadRows(chronologicalMessages, {
      currentUserId,
      lastReadAt: viewerLastReadAt,
      blockedUserIds: blockedSet,
      timeZone: resolvedTz,
      locale,
      now,
      streamingAssistantText: isNoPermission ? '' : streamingAssistantText,
      streamingSenderName,
    });
    return toInvertedThreadRows(chronologicalRows);
  }, [
    blockedSet,
    chronologicalMessages,
    currentUserId,
    isNoPermission,
    locale,
    now,
    resolvedTz,
    streamingAssistantText,
    streamingSenderName,
    viewerLastReadAt,
  ]);

  const seenReceipt = useMemo(
    () =>
      computeChatSeenReceipt({
        conversation,
        chronologicalMessages,
        currentUserId,
        blockedUserIds: blockedSet,
      }),
    [blockedSet, chronologicalMessages, conversation, currentUserId]
  );

  const realMessageIds = useMemo(
    () => scopedVisibleNewestFirst.map((msg) => msg.id),
    [scopedVisibleNewestFirst]
  );
  const streamingActive = !isNoPermission && streamingAssistantText.length > 0;

  const messageIdsSignature = useMemo(
    () =>
      `${streamingActive ? '1' : '0'}\u0002${realMessageIds.join('\u0001')}`,
    [realMessageIds, streamingActive]
  );

  useEffect(() => {
    if (isNoPermission || status === 'loading') return;
    const transition = reconcileThreadListUpdate(scrollStateRef.current, {
      messageIdsNewestFirst: realMessageIds,
      streamingActive,
    });
    if (transition.state !== scrollStateRef.current) {
      scrollStateRef.current = transition.state;
      setScrollState(transition.state);
    }
    if (transition.shouldJumpToNewest) {
      listRef.current?.scrollToOffset({
        offset: 0,
        animated: !reducedMotion,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey, isNoPermission, messageIdsSignature, reducedMotion, status]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = applyScrollOffset(
        scrollStateRef.current,
        event.nativeEvent.contentOffset.y
      );
      if (next !== scrollStateRef.current) {
        scrollStateRef.current = next;
        setScrollState(next);
      }
    },
    []
  );

  const handleJumpToNewest = useCallback(() => {
    const newestId = realMessageIds[0] ?? null;
    const transition = applyJumpToNewestTap(scrollStateRef.current, newestId);
    scrollStateRef.current = transition.state;
    setScrollState(transition.state);
    listRef.current?.scrollToOffset({
      offset: 0,
      animated: !reducedMotion,
    });
  }, [realMessageIds, reducedMotion]);

  const handleSafeOpenLink = useCallback<ChatOpenLinkHandler>(
    async (href, host) => {
      if (!onOpenLink) return;
      const captured = contextKeyRef.current;
      setInlineError(null);
      try {
        await onOpenLink(href, host);
      } catch {
        if (contextKeyRef.current === captured) {
          setInlineError(m.settingsLinkOpenError);
        }
      }
    },
    [m.settingsLinkOpenError, onOpenLink]
  );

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
    (msg: ChatThreadMessage): boolean => {
      if (isChatMessageDeleted(msg) || msg.streaming || msg.kind === 'system') {
        return false;
      }
      const synced = isMessageSynced(msg);
      return (
        (synced &&
          !isReadOnly &&
          permissions.canReact &&
          Boolean(onToggleReaction)) ||
        (synced &&
          !isReadOnly &&
          !composerBlocked &&
          permissions.canSend &&
          permissions.canReply) ||
        (permissions.canCopy &&
          msg.content.trim().length > 0 &&
          Boolean(onCopyText)) ||
        (Boolean(onDeleteMessage) && canDeleteChatMessage(msg, permissions)) ||
        (isServerConv &&
          Boolean(onSafetyAction) &&
          chatMessageAllowsSafetyActions(msg, currentUserId) &&
          (permissions.canReportMessage ||
            permissions.canReportSender ||
            permissions.canBlockSender))
      );
    },
    [
      composerBlocked,
      currentUserId,
      isReadOnly,
      isServerConv,
      onCopyText,
      onDeleteMessage,
      onSafetyAction,
      onToggleReaction,
      permissions,
    ]
  );

  const handleToggleReaction = useCallback(
    async (message: ChatThreadMessage, emoji: string) => {
      if (
        !permissions.canReact ||
        isReadOnly ||
        !onToggleReaction ||
        !currentUserId ||
        isChatMessageDeleted(message) ||
        !isMessageSynced(message)
      ) {
        return;
      }
      const currentMsg = messagesById.get(message.id) ?? message;
      const reacted = (currentMsg.reactions ?? []).some(
        (r) => r.emoji === emoji && r.userIds.includes(currentUserId)
      );
      const opKey = `${message.id}\u0000${emoji}`;
      const captured = contextKeyRef.current;
      opSeqRef.current += 1;
      const opId = opSeqRef.current;
      latestReactionOpRef.current.set(opKey, opId);
      setInlineError(null);
      setOptimisticReactions((prev) => ({ ...prev, [opKey]: !reacted }));

      const settle = (failed: boolean) => {
        if (
          contextKeyRef.current !== captured ||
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
        if (failed) setInlineError(m.chatReactionFailed);
      };

      try {
        await onToggleReaction(currentMsg, emoji, !reacted);
        settle(false);
      } catch {
        settle(true);
      }
    },
    [
      currentUserId,
      isReadOnly,
      m.chatReactionFailed,
      messagesById,
      onToggleReaction,
      permissions.canReact,
    ]
  );

  const handleDeleteMessage = useCallback(
    async (message: ChatThreadMessage) => {
      if (!onDeleteMessage) return;
      const captured = contextKeyRef.current;
      await onDeleteMessage(message);
      if (contextKeyRef.current === captured) {
        setReplyToMessageId((prev) => (prev === message.id ? null : prev));
      }
    },
    [onDeleteMessage]
  );

  const handleJumpToReply = useCallback(
    (parentId: string) => {
      const index = invertedRows.findIndex(
        (row) => row.kind === 'message' && row.message.id === parentId
      );
      if (index >= 0) {
        try {
          listRef.current?.scrollToIndex({
            index,
            animated: !reducedMotion,
            viewPosition: 0.4,
          });
        } catch {
          // FlatList may not have measured the target index yet.
        }
      }
      setHighlightedMessageId(parentId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
      }, 1400);
    },
    [invertedRows, reducedMotion]
  );

  const handlePreviewMedia = useCallback(
    (attachment: ChatAttachmentItemData) => {
      if (!permissions.canOpenAttachments) return;
      if (getAttachmentKind(attachment.contentType) === 'video') {
        setActiveVideoMedia(attachment);
      } else {
        setActiveImageMedia(attachment);
      }
    },
    [permissions.canOpenAttachments]
  );

  return {
    resolvedTz,
    blockedSet,
    isNoPermission,
    isReadOnly,
    isServerConv,
    listRef,
    scrollState,
    invertedRows,
    messagesById,
    seenReceipt,
    activeReplyTarget,
    activeActionsMessage,
    activeImageMedia,
    activeVideoMedia,
    highlightedMessageId,
    inlineError,
    leaveConfirmOpen,
    setReplyToMessageId,
    setActiveActionsMessageId,
    setActiveImageMedia,
    setActiveVideoMedia,
    setHasUnsavedDraft,
    setLeaveConfirmOpen,
    handleRequestBack,
    handleScroll,
    handleJumpToNewest,
    handleSafeOpenLink,
    hasActionsForMessage,
    handleToggleReaction,
    handleDeleteMessage,
    handleJumpToReply,
    handlePreviewMedia,
  };
}
