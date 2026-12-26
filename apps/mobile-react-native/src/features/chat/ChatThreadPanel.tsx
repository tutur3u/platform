import React, { useCallback, useMemo } from 'react';
import {
  FlatList,
  ScrollView,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  EmptyState,
  Screen,
  ScreenStateGate,
  Text,
  useReducedMotion,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatFullScreenMediaModal } from './ChatFullScreenMediaModal';
import { ChatFullScreenVideoModal } from './ChatFullScreenVideoModal';
import { ChatMessageActionsSheet } from './ChatMessageActionsSheet';
import { ChatMessageComposer } from './ChatMessageComposer';
import { ChatStreamingRow } from './ChatStreamingRow';
import { ChatDayDivider, ChatUnreadDivider } from './ChatThreadDividers';
import { ChatThreadMessageRow } from './ChatThreadMessageRow';
import { ChatTypingRow } from './ChatTypingRow';
import {
  isReplyValidForConversation,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatSafetyActionKind,
  type ChatSendPayload,
} from './messageTypes';
import { formatConversationTitle } from './peopleSafety';
import type {
  ChatLinkPreviewData,
  ChatOpenLinkHandler,
  ChatThreadConversation,
  ChatThreadMessage,
  ChatThreadRow,
  ChatTypingPerson,
  ChatVideoPlaybackState,
  ChatVideoSurfaceProps,
} from './threadTypes';
import { useChatThreadState } from './useChatThreadState';

export interface ChatThreadPanelProps {
  /** Required account + workspace isolation key. Resets all thread state when changed. */
  readonly scopeKey: string;
  readonly conversationId: string;
  readonly status: ScreenStatus;
  readonly conversation?: ChatThreadConversation | null;
  readonly offline?: boolean;
  readonly errorBanner?: string | null;
  readonly locale?: Locale;
  readonly title?: string;
  readonly subtitle?: string;
  readonly currentUserId?: string | null;
  readonly timeZone?: string | null;
  readonly use24Hour?: boolean;
  readonly now?: Date;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  /** Ordered newest-first (consistent with `ChatConversationScreen` & `ChatMessageThreadPanel`). */
  readonly messages: readonly ChatThreadMessage[];
  readonly linkPreviewsByMessageId?: Readonly<
    Record<string, readonly ChatLinkPreviewData[]>
  >;
  readonly typingPeople?: readonly ChatTypingPerson[];
  readonly streamingAssistantText?: string;
  readonly streamingSenderName?: string;
  readonly permissions: ChatMessagePermissions;
  readonly readOnly?: boolean;
  readonly composerBlocked?: boolean;
  readonly typingEnabled?: boolean;
  readonly pendingAttachments?: readonly ChatAttachmentItemData[];
  readonly uploadingAttachment?: boolean;
  readonly sending?: boolean;
  readonly hasOlderMessages?: boolean;
  readonly loadingOlder?: boolean;
  readonly mediaStatus?: ScreenStatus;
  readonly renderVideoSurface?: (
    props: ChatVideoSurfaceProps
  ) => React.ReactNode;
  readonly onLoadOlder?: () => void;
  readonly onSendMessage: (payload: ChatSendPayload) => void | Promise<void>;
  readonly onTypingChanged?: (text: string) => void;
  readonly onTypingStopped?: () => void;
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
  readonly onRetryMessage?: (messageId: string) => void;
  readonly onPickFile?: () => void | Promise<void>;
  readonly onPickMedia?: () => void | Promise<void>;
  readonly onRemoveAttachment?: (attachmentId: string) => void;
  readonly onRetryAttachment?: (attachmentId: string) => void;
  readonly onOpenAttachment?: (
    attachment: ChatAttachmentItemData,
    safeUrl: string
  ) => void | Promise<void>;
  readonly onRetryMedia?: () => void;
  readonly onVideoPlaybackChange?: (state: ChatVideoPlaybackState) => void;
  readonly onRetry?: () => void;
  readonly onBack?: () => void;
  readonly headerRight?: React.ReactNode;
}

const rowKeyExtractor = (row: ChatThreadRow) => row.id;

export function ChatThreadPanel({
  scopeKey,
  conversationId,
  status,
  conversation = null,
  offline = false,
  errorBanner,
  locale = 'en',
  title,
  subtitle,
  currentUserId = null,
  timeZone,
  use24Hour,
  now,
  blockedUserIds,
  messages,
  linkPreviewsByMessageId,
  typingPeople = [],
  streamingAssistantText = '',
  streamingSenderName,
  permissions,
  readOnly = false,
  composerBlocked = false,
  typingEnabled = true,
  pendingAttachments = [],
  uploadingAttachment = false,
  sending = false,
  hasOlderMessages = false,
  loadingOlder = false,
  mediaStatus = 'ready',
  renderVideoSurface,
  onLoadOlder,
  onSendMessage,
  onTypingChanged,
  onTypingStopped,
  onOpenLink,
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
  onVideoPlaybackChange,
  onRetry,
  onBack,
  headerRight,
}: ChatThreadPanelProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const m = getMessages(locale);

  const state = useChatThreadState({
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
  });

  const showSenderNames = conversation?.kind !== 'direct';
  const isDirect = conversation?.kind === 'direct';

  const renderRow = useCallback(
    ({ item }: ListRenderItemInfo<ChatThreadRow>) => {
      switch (item.kind) {
        case 'day':
          return (
            <ChatDayDivider label={item.label} testID={`chat-${item.id}`} />
          );
        case 'unread':
          return <ChatUnreadDivider locale={locale} />;
        case 'streaming':
          return (
            <ChatStreamingRow
              content={item.content}
              senderName={item.senderName}
              showSenderName={showSenderNames}
              onOpenLink={onOpenLink ? state.handleSafeOpenLink : undefined}
              locale={locale}
            />
          );
        case 'message': {
          const msg = item.message;
          const replyParent = msg.replyToMessageId
            ? (state.messagesById.get(msg.replyToMessageId) ?? null)
            : null;
          return (
            <ChatThreadMessageRow
              conversationId={conversationId}
              message={msg}
              isMine={item.isMine}
              startsGroup={item.startsGroup}
              endsGroup={item.endsGroup}
              currentUserId={currentUserId}
              showSenderName={showSenderNames}
              directConversation={isDirect}
              replyParent={replyParent}
              highlighted={state.highlightedMessageId === msg.id}
              readOnly={state.isReadOnly}
              canOpenActions={state.hasActionsForMessage(msg)}
              permissions={permissions}
              timeZone={state.resolvedTz}
              use24Hour={use24Hour}
              linkPreviews={linkPreviewsByMessageId?.[msg.id]}
              seenReaders={
                state.seenReceipt?.messageId === msg.id
                  ? state.seenReceipt.readers
                  : null
              }
              blockedUserIds={state.blockedSet}
              onOpenLink={onOpenLink ? state.handleSafeOpenLink : undefined}
              onJumpToReply={state.handleJumpToReply}
              onOpenActions={(target) =>
                state.setActiveActionsMessageId(target.id)
              }
              onToggleReaction={(target, emoji) => {
                void state.handleToggleReaction(target, emoji);
              }}
              onRetryMessage={onRetryMessage}
              onPreviewMedia={state.handlePreviewMedia}
              onOpenAttachment={onOpenAttachment}
              onRetryAttachment={onRetryAttachment}
              locale={locale}
            />
          );
        }
      }
    },
    [
      conversationId,
      currentUserId,
      isDirect,
      linkPreviewsByMessageId,
      locale,
      onOpenAttachment,
      onOpenLink,
      onRetryAttachment,
      onRetryMessage,
      permissions,
      showSenderNames,
      state,
      use24Hour,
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
          size="sm"
          loading={loadingOlder}
          disabled={loadingOlder}
          onPress={onLoadOlder}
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

  const resolvedTitle = useMemo(() => {
    if (state.isNoPermission) return m.chatTitle;
    if (title && title.trim().length > 0) return title.trim();
    if (conversation) {
      return formatConversationTitle(
        {
          title: conversation.title,
          kind: conversation.kind,
          members: conversation.members,
        },
        m.chatUntitled
      );
    }
    return m.chatUntitled;
  }, [conversation, m.chatTitle, m.chatUntitled, state.isNoPermission, title]);

  const noConversationOpen =
    !state.isNoPermission &&
    status === 'ready' &&
    conversation === null &&
    messages.length === 0;
  const isReadOnlyAgent = Boolean(conversation?.isReadOnlyAgent);
  const readOnlyAgentText =
    conversation?.latestMessageContent ?? conversation?.description ?? '';
  const hasEmptyThreadStart =
    status === 'ready' &&
    !offline &&
    conversation !== null &&
    !isReadOnlyAgent &&
    state.invertedRows.length === 0;
  const gateStatus: ScreenStatus =
    status === 'ready' &&
    state.invertedRows.length === 0 &&
    !isReadOnlyAgent &&
    !hasEmptyThreadStart
      ? 'empty'
      : status;
  const gateHasSavedContent = isReadOnlyAgent
    ? readOnlyAgentText.trim().length > 0
    : state.invertedRows.length > 0;

  const showJumpButton =
    !state.isNoPermission &&
    !isReadOnlyAgent &&
    status === 'ready' &&
    state.invertedRows.length > 0 &&
    !state.scrollState.isAtNewest;

  const jumpButtonLabel =
    state.scrollState.pendingNewCount > 0
      ? formatMessage(
          m.chatJumpToNewestCount,
          { count: state.scrollState.pendingNewCount },
          locale
        )
      : m.chatJumpToNewest;

  const resolveFullMessage = (target: { id: string }) =>
    state.messagesById.get(target.id) ?? (target as ChatThreadMessage);

  return (
    <Screen
      title={resolvedTitle}
      subtitle={state.isNoPermission ? undefined : subtitle}
      onBack={onBack ? state.handleRequestBack : undefined}
      backLabel={m.navBack}
      headerRight={state.isNoPermission ? undefined : headerRight}
      testID="chat-thread-panel"
    >
      {state.inlineError && !state.isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['2'],
          }}
        >
          <Banner
            tone="error"
            title={state.inlineError}
            testID="chat-thread-inline-error"
          />
        </View>
      ) : null}

      <View style={styles.flex}>
        {noConversationOpen ? (
          <View style={styles.flex}>
            {errorBanner ? (
              <View
                style={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingTop: theme.space['3'],
                }}
              >
                <Banner
                  testID="screen-error-banner"
                  tone="error"
                  title={errorBanner}
                  actionLabel={onRetry ? m.chatRetry : undefined}
                  onAction={onRetry}
                />
              </View>
            ) : null}
            <View style={styles.center}>
              <EmptyState
                icon="chatbubbles-outline"
                tone="blue"
                title={m.chatSelectConversationTitle}
                description={m.chatSelectConversationDescription}
                testID="chat-no-conversation-selected"
              />
            </View>
          </View>
        ) : (
          <ScreenStateGate
            status={gateStatus}
            offline={offline}
            hasSavedContent={gateHasSavedContent}
            errorBanner={state.isNoPermission ? null : errorBanner}
            emptyIcon="chatbubble-ellipses-outline"
            onRetry={onRetry}
            labels={{
              loading: m.commonLoading,
              emptyTitle: m.chatNoMessagesTitle,
              emptyDescription: m.chatNoMessagesDescription,
              errorTitle: m.commonSomethingWentWrong,
              errorDescription: m.chatMessagesLoadError,
              retryLabel: m.chatRetry,
              offlineTitle: m.screenOfflineTitle,
              offlineDescription: m.screenOfflineDescription,
              noPermissionTitle: m.chatNoAccessTitle,
              noPermissionDescription: m.chatNoAccessDescription,
            }}
          >
            {isReadOnlyAgent ? (
              <ScrollView
                testID="chat-readonly-agent-body"
                contentContainerStyle={{ padding: theme.space['5'] }}
              >
                <Text variant="body">{readOnlyAgentText}</Text>
              </ScrollView>
            ) : hasEmptyThreadStart ? (
              <View style={styles.center} testID="chat-thread-start">
                <Avatar name={resolvedTitle} size={56} tone="blue" />
                <Text
                  variant="heading"
                  align="center"
                  style={{ marginTop: theme.space['3'] }}
                >
                  {resolvedTitle}
                </Text>
                <Text
                  variant="body-sm"
                  tone="muted"
                  align="center"
                  style={{
                    marginTop: theme.space['1'],
                    paddingHorizontal: theme.space['6'],
                  }}
                >
                  {m.chatNoMessagesDescription}
                </Text>
              </View>
            ) : (
              <FlatList
                ref={state.listRef}
                testID="chat-thread-list"
                data={state.invertedRows}
                keyExtractor={rowKeyExtractor}
                renderItem={renderRow}
                inverted
                maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
                onScroll={state.handleScroll}
                scrollEventThrottle={16}
                ListFooterComponent={listFooter}
                contentContainerStyle={{ paddingVertical: theme.space['2'] }}
                initialNumToRender={20}
                maxToRenderPerBatch={20}
                windowSize={9}
                keyboardDismissMode="on-drag"
              />
            )}
          </ScreenStateGate>
        )}

        {showJumpButton ? (
          <View
            style={[
              styles.jumpWrap,
              { right: theme.mobile.gutter, bottom: theme.space['3'] },
            ]}
          >
            <Button
              label={jumpButtonLabel}
              icon="arrow-down-outline"
              variant="primary"
              size="sm"
              onPress={state.handleJumpToNewest}
              testID="chat-jump-to-newest"
            />
          </View>
        ) : null}
      </View>

      {!state.isNoPermission && !state.isReadOnly && !noConversationOpen ? (
        <ChatTypingRow
          typists={typingPeople}
          currentUserId={currentUserId}
          blockedUserIds={state.blockedSet}
          locale={locale}
        />
      ) : null}

      {!state.isNoPermission && !noConversationOpen ? (
        <ChatMessageComposer
          scopeKey={scopeKey}
          conversationId={conversationId}
          permissions={permissions}
          replyTo={state.activeReplyTarget}
          pendingAttachments={pendingAttachments}
          sending={sending}
          uploadingAttachment={uploadingAttachment}
          readOnly={state.isReadOnly}
          composerBlocked={composerBlocked}
          typingEnabled={typingEnabled}
          onSendMessage={onSendMessage}
          onCancelReply={() => state.setReplyToMessageId(null)}
          onPickFile={onPickFile}
          onPickMedia={onPickMedia}
          onRemoveAttachment={onRemoveAttachment}
          onRetryAttachment={onRetryAttachment}
          onDraftStateChange={state.setHasUnsavedDraft}
          onTypingChanged={onTypingChanged}
          onTypingStopped={onTypingStopped}
          locale={locale}
        />
      ) : null}

      {!state.isNoPermission ? (
        <ChatMessageActionsSheet
          scopeKey={scopeKey}
          conversationId={conversationId}
          visible={state.activeActionsMessage !== null}
          message={state.activeActionsMessage}
          currentUserId={currentUserId}
          isServerConversation={state.isServerConv}
          readOnly={state.isReadOnly}
          composerBlocked={composerBlocked}
          permissions={permissions}
          onClose={() => state.setActiveActionsMessageId(null)}
          onToggleReaction={
            onToggleReaction
              ? (target, emoji) =>
                  state.handleToggleReaction(resolveFullMessage(target), emoji)
              : undefined
          }
          onReply={(target) => {
            if (
              permissions.canSend &&
              permissions.canReply &&
              !state.isReadOnly &&
              !composerBlocked &&
              isReplyValidForConversation(target, conversationId)
            ) {
              state.setReplyToMessageId(target.id);
            }
          }}
          onCopyText={
            onCopyText
              ? (target) => onCopyText(resolveFullMessage(target))
              : undefined
          }
          onDeleteMessage={
            onDeleteMessage
              ? (target) =>
                  state.handleDeleteMessage(resolveFullMessage(target))
              : undefined
          }
          onSafetyAction={
            onSafetyAction
              ? (target, action) =>
                  onSafetyAction(resolveFullMessage(target), action)
              : undefined
          }
          locale={locale}
        />
      ) : null}

      {!state.isNoPermission ? (
        <ChatFullScreenMediaModal
          scopeKey={scopeKey}
          conversationId={conversationId}
          visible={state.activeImageMedia !== null}
          attachment={state.activeImageMedia}
          status={mediaStatus}
          offline={offline}
          onClose={() => state.setActiveImageMedia(null)}
          onRetry={onRetryMedia}
          locale={locale}
        />
      ) : null}

      {!state.isNoPermission ? (
        <ChatFullScreenVideoModal
          scopeKey={scopeKey}
          conversationId={conversationId}
          visible={state.activeVideoMedia !== null}
          attachment={state.activeVideoMedia}
          status={mediaStatus}
          offline={offline}
          renderVideoSurface={renderVideoSurface}
          onClose={() => state.setActiveVideoMedia(null)}
          onRetry={onRetryMedia}
          onPlaybackChange={onVideoPlaybackChange}
          locale={locale}
        />
      ) : null}

      <Dialog
        visible={state.leaveConfirmOpen && !state.isNoPermission}
        title={m.chatDiscardDraftConfirm}
        description={m.chatDiscardDraftDescription}
        confirmLabel={m.chatDiscardDraftLeave}
        cancelLabel={m.chatDiscardDraftStay}
        destructive
        onConfirm={() => {
          state.setLeaveConfirmOpen(false);
          onBack?.();
        }}
        onCancel={() => state.setLeaveConfirmOpen(false)}
        testID="chat-discard-draft-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpWrap: {
    position: 'absolute',
  },
});
