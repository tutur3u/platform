import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  EmptyState,
  ListRow,
  ScreenStateGate,
  SearchField,
  Section,
  Sheet,
  Switch,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  ChatAiObservabilitySection,
  ChatAiSettingsSection,
  type ChatAiDraftCache,
} from './ChatAiSettingsSection';
import {
  ChatDetailsActionsFooter,
  ChatDetailsDialogs,
} from './ChatDetailsDialogs';
import {
  ChatDetailsMembersSection,
  ChatDetailsSharedSection,
} from './ChatDetailsMembersSection';
import {
  filterVisibleMessages,
  filterVisibleSharedContent,
  formatConversationTitle,
  formatPersonName,
  resolveDirectPeer,
  toBlockedIdSet,
} from './peopleSafety';
import type {
  ChatAiObservabilityData,
  ChatAiSettingsData,
  ChatAiSettingsDraft,
  ChatConversationDetail,
  ChatDetailsMessageItem,
  ChatSharedContentData,
  ChatUserProfile,
} from './peopleTypes';

export interface ChatDetailsSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all sheet state and closes the sheet. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  conversation: ChatConversationDetail | null;
  currentUserId?: string | null;
  messages?: readonly ChatDetailsMessageItem[];
  blockedUserIds?: readonly string[] | ReadonlySet<string>;
  sharedContent?: ChatSharedContentData | null;
  aiSettings?: ChatAiSettingsData | null;
  aiObservability?: ChatAiObservabilityData | null;
  /** Gates AI settings editing, AI observability, and channel/AI archive/delete (defaults to false). */
  canManageChat?: boolean;
  /** Optional override to further restrict AI settings editing (defaults to canManageChat, never grants without canManageChat). */
  canEditAiSettings?: boolean;
  onClose: () => void;
  onRetry?: () => void;
  onToggleMute?: (muted: boolean) => void | Promise<void>;
  onSaveAiSettings?: (draft: ChatAiSettingsDraft) => void | Promise<void>;
  onOpenLink?: (url: string) => void;
  onReportUser?: (
    user: ChatUserProfile,
    options: { offerBlock: boolean }
  ) => void;
  onBlockUser?: (user: ChatUserProfile) => void;
  onUnblockUser?: (user: ChatUserProfile) => void | Promise<void>;
  onLeaveConversation?: (
    conversation: ChatConversationDetail
  ) => void | Promise<void>;
  onDeleteConversation?: (
    conversation: ChatConversationDetail
  ) => void | Promise<void>;
}

export function ChatDetailsSheet({
  visible,
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  conversation,
  currentUserId,
  messages = [],
  blockedUserIds,
  sharedContent = null,
  aiSettings = null,
  aiObservability = null,
  canManageChat = false,
  canEditAiSettings,
  onClose,
  onRetry,
  onToggleMute,
  onSaveAiSettings,
  onOpenLink,
  onReportUser,
  onBlockUser,
  onUnblockUser,
  onLeaveConversation,
  onDeleteConversation,
}: ChatDetailsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [aiDirty, setAiDirty] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [closeConfirmMode, setCloseConfirmMode] = useState<
    'leave' | 'delete' | null
  >(null);
  const [closeConfirmError, setCloseConfirmError] = useState<string | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const lastConversationIdRef = useRef<string | null>(conversation?.id ?? null);
  const prevVisibleRef = useRef(visible);
  const aiDraftCacheRef = useRef<ChatAiDraftCache | null>(null);

  const resetSheetState = useCallback(() => {
    generationRef.current += 1;
    aiDraftCacheRef.current = null;
    setQuery('');
    setAiDirty(false);
    setDiscardOpen(false);
    setCloseConfirmMode(null);
    setCloseConfirmError(null);
    setActionError(null);
    setActionSuccess(null);
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== scopeKey;
    const nextConversationId = conversation?.id ?? null;
    const recordChanged =
      !scopeChanged &&
      nextConversationId !== null &&
      lastConversationIdRef.current !== null &&
      nextConversationId !== lastConversationIdRef.current;

    if (scopeChanged) {
      prevScopeKeyRef.current = scopeKey;
      lastConversationIdRef.current = nextConversationId;
      resetSheetState();
      if (visible) onClose();
      return;
    }

    if (recordChanged) {
      lastConversationIdRef.current = nextConversationId;
      resetSheetState();
      if (visible) onClose();
      return;
    }

    if (nextConversationId !== null) {
      lastConversationIdRef.current = nextConversationId;
    }
  }, [conversation?.id, onClose, resetSheetState, scopeKey, visible]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      lastConversationIdRef.current = null;
      resetSheetState();
    }
    prevVisibleRef.current = visible;
  }, [resetSheetState, visible]);

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      aiDraftCacheRef.current = null;
      setAiDirty(false);
      setDiscardOpen(false);
      setCloseConfirmMode(null);
      setCloseConfirmError(null);
    }
  }, [isNoPermission]);

  useEffect(() => {
    if (!canManageChat && closeConfirmMode === 'delete') {
      setCloseConfirmMode(null);
      setCloseConfirmError(null);
    }
  }, [canManageChat, closeConfirmMode]);

  const blockedSet = useMemo(
    () => toBlockedIdSet(blockedUserIds),
    [blockedUserIds]
  );
  const visibleMessages = useMemo(
    () => filterVisibleMessages(messages, blockedSet),
    [messages, blockedSet]
  );
  const visibleSharedContent = useMemo(
    () =>
      sharedContent === null
        ? null
        : filterVisibleSharedContent(sharedContent, blockedSet),
    [sharedContent, blockedSet]
  );

  const trimmedQuery = query.trim().toLowerCase();
  const matchedMessages = useMemo(() => {
    if (trimmedQuery.length === 0) return [];
    return visibleMessages.filter(
      (msg) =>
        !msg.deleted &&
        msg.deletedAt == null &&
        msg.content.toLowerCase().includes(trimmedQuery)
    );
  }, [trimmedQuery, visibleMessages]);

  const muteLock = useSubmitLock();
  const unblockLock = useSubmitLock();
  const closeConversationLock = useSubmitLock();

  const requestClose = useCallback(() => {
    if (closeConversationLock.isLocked) return;
    if (!isNoPermission && aiDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  }, [aiDirty, closeConversationLock.isLocked, isNoPermission, onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, requestClose]);

  const displayTitle =
    !isNoPermission && conversation
      ? formatConversationTitle(conversation, m.chatUntitled)
      : m.chatDetails;

  const peer = useMemo(
    () =>
      !isNoPermission ? resolveDirectPeer(conversation, currentUserId) : null,
    [conversation, currentUserId, isNoPermission]
  );
  const peerBlocked = peer ? blockedSet.has(peer.id) : false;

  const ownMember = useMemo(() => {
    if (!conversation || !currentUserId) return null;
    return (
      conversation.members.find((member) => member.userId === currentUserId) ??
      null
    );
  }, [conversation, currentUserId]);

  const isMuted = ownMember?.muted ?? conversation?.muted ?? false;
  const canLeave = Boolean(
    conversation &&
    !conversation.isReadOnlyAgent &&
    (conversation.kind === 'direct' || conversation.kind === 'group')
  );
  const canArchive = Boolean(
    conversation && !conversation.isReadOnlyAgent && !canLeave && canManageChat
  );
  const effectiveCanEditAiSettings =
    canManageChat && (canEditAiSettings ?? canManageChat);

  const formatMessageSender = (msg: ChatDetailsMessageItem): string => {
    const trimmed = msg.senderName?.trim() ?? '';
    if (msg.kind === 'assistant') {
      return trimmed.length > 0 ? trimmed : 'Mira';
    }
    return trimmed.length > 0 ? trimmed : m.chatUnknownSender;
  };

  const handleToggleMute = (nextMuted: boolean) => {
    if (!onToggleMute || muteLock.isLocked) return;
    const generation = generationRef.current;
    setActionError(null);
    muteLock.run(async () => {
      try {
        await onToggleMute(nextMuted);
      } catch {
        if (generationRef.current !== generation) return;
        setActionError(m.chatActionFailed);
      }
    });
  };

  const handleUnblockPeer = () => {
    if (!peer || !onUnblockUser || offline || unblockLock.isLocked) return;
    const generation = generationRef.current;
    const peerName = formatPersonName(peer, m.chatUnknownSender);
    setActionError(null);
    setActionSuccess(null);
    unblockLock.run(async () => {
      try {
        await onUnblockUser(peer);
        if (generationRef.current !== generation) return;
        setActionSuccess(
          formatMessage(m.chatSafetyUnblocked, { name: peerName })
        );
      } catch {
        if (generationRef.current !== generation) return;
        setActionError(m.chatSafetyUnblockFailed);
      }
    });
  };

  const handleConfirmCloseConversation = () => {
    if (!conversation || !closeConfirmMode || closeConversationLock.isLocked) {
      return;
    }
    const handler =
      closeConfirmMode === 'leave' ? onLeaveConversation : onDeleteConversation;
    if (!handler) return;
    const generation = generationRef.current;
    setCloseConfirmError(null);
    closeConversationLock.run(async () => {
      try {
        await handler(conversation);
        if (generationRef.current !== generation) return;
        setCloseConfirmMode(null);
        onClose();
      } catch {
        if (generationRef.current !== generation) return;
        setCloseConfirmError(m.chatActionFailed);
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && conversation === null ? 'empty' : status;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={requestClose}
        title={displayTitle}
        closeLabel={m.commonClose}
        dismissDisabled={closeConversationLock.isLocked}
        testID="chat-details-sheet"
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={!isNoPermission && conversation !== null}
          errorBanner={errorBanner}
          emptyIcon="chatbubbles-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.chatSelectConversationTitle,
            emptyDescription: m.chatSelectConversationDescription,
            errorTitle: m.commonSomethingWentWrong,
            retryLabel: m.chatRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.chatNoAccessTitle,
            noPermissionDescription: m.chatNoAccessDescription,
          }}
        >
          {conversation ? (
            <View style={{ gap: theme.space['4'] }}>
              <View style={[styles.headerMeta, { gap: theme.space['3'] }]}>
                <Avatar
                  name={displayTitle}
                  uri={peer?.avatarUrl}
                  size={40}
                  tone={conversation.kind === 'ai' ? 'purple' : 'blue'}
                />
                <View style={styles.flex}>
                  <Text variant="body-sm" tone="muted">
                    {formatMessage(m.chatMembersCount, {
                      count: conversation.memberCount,
                    })}
                  </Text>
                </View>
              </View>

              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={m.chatSearchMessages}
                clearLabel={m.commonClearSearch}
                testID="chat-details-search"
              />

              {actionError ? (
                <Banner
                  tone="error"
                  title={actionError}
                  testID="chat-details-error"
                />
              ) : null}

              {actionSuccess ? (
                <Banner
                  tone="success"
                  title={actionSuccess}
                  testID="chat-details-success"
                />
              ) : null}

              {trimmedQuery.length > 0 ? (
                matchedMessages.length === 0 ? (
                  <EmptyState
                    icon="search"
                    tone="gray"
                    title={m.chatNoSearchResults}
                    testID="chat-details-search-empty"
                  />
                ) : (
                  <Section title={m.chatSearchMessagesSection}>
                    {matchedMessages.map((msg, index) => (
                      <ListRow
                        key={msg.id}
                        title={msg.content}
                        subtitle={formatMessageSender(msg)}
                        leadingIcon="chatbubble-ellipses-outline"
                        divider={index < matchedMessages.length - 1}
                        testID={`chat-details-match-${msg.id}`}
                      />
                    ))}
                  </Section>
                )
              ) : (
                <>
                  <ChatDetailsMembersSection
                    locale={locale}
                    conversation={conversation}
                  />

                  <ChatDetailsSharedSection
                    locale={locale}
                    content={visibleSharedContent}
                    onOpenLink={onOpenLink}
                  />

                  {conversation.kind === 'ai' ? (
                    <>
                      {!conversation.isReadOnlyAgent ? (
                        <ChatAiSettingsSection
                          scopeKey={scopeKey}
                          conversationId={conversation.id}
                          locale={locale}
                          settings={aiSettings}
                          canEdit={effectiveCanEditAiSettings}
                          draftCacheRef={aiDraftCacheRef}
                          onSave={onSaveAiSettings}
                          onDirtyChange={setAiDirty}
                        />
                      ) : null}
                      {canManageChat ? (
                        <ChatAiObservabilitySection
                          locale={locale}
                          observability={aiObservability}
                        />
                      ) : null}
                    </>
                  ) : null}

                  {!conversation.isReadOnlyAgent && currentUserId ? (
                    <Section title={m.chatNotifications}>
                      <View style={{ paddingHorizontal: theme.space['3'] }}>
                        <Switch
                          label={m.chatMuteNotifications}
                          description={m.chatMuteNotificationsDescription}
                          value={isMuted}
                          disabled={muteLock.isLocked || !onToggleMute}
                          onValueChange={handleToggleMute}
                          testID="chat-details-mute"
                        />
                      </View>
                    </Section>
                  ) : null}

                  <ChatDetailsActionsFooter
                    locale={locale}
                    peer={peer}
                    peerBlocked={peerBlocked}
                    offline={offline}
                    unblocking={unblockLock.isLocked}
                    canLeave={canLeave}
                    canArchive={canArchive}
                    hasReportCallback={Boolean(onReportUser)}
                    hasBlockCallback={Boolean(onBlockUser)}
                    hasUnblockCallback={Boolean(onUnblockUser)}
                    hasLeaveCallback={Boolean(onLeaveConversation)}
                    hasDeleteCallback={Boolean(onDeleteConversation)}
                    onReportPeer={() => {
                      if (peer)
                        onReportUser?.(peer, { offerBlock: !peerBlocked });
                    }}
                    onBlockPeer={() => {
                      if (peer) onBlockUser?.(peer);
                    }}
                    onUnblockPeer={handleUnblockPeer}
                    onRequestLeave={() => {
                      setCloseConfirmError(null);
                      setCloseConfirmMode('leave');
                    }}
                    onRequestDelete={() => {
                      setCloseConfirmError(null);
                      setCloseConfirmMode('delete');
                    }}
                  />
                </>
              )}
            </View>
          ) : null}
        </ScreenStateGate>
      </Sheet>

      <ChatDetailsDialogs
        locale={locale}
        visible={visible && !isNoPermission}
        displayTitle={displayTitle}
        closeConfirmMode={closeConfirmMode}
        closeConfirmError={closeConfirmError}
        closeConfirmLoading={closeConversationLock.isLocked}
        onCancelCloseConfirm={() => {
          setCloseConfirmMode(null);
          setCloseConfirmError(null);
        }}
        onConfirmCloseConversation={handleConfirmCloseConversation}
        discardOpen={discardOpen}
        onCancelDiscard={() => setDiscardOpen(false)}
        onConfirmDiscard={() => {
          setDiscardOpen(false);
          aiDraftCacheRef.current = null;
          setAiDirty(false);
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
