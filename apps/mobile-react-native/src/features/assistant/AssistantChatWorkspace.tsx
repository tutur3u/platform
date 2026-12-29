import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  AssistantAttachmentSheet,
  AssistantCaptureSheet,
} from './AssistantAttachmentSheet';
import { AssistantConversationDialogs } from './AssistantConversationDialogs';
import {
  AssistantCreationHoldBanner,
  AssistantNewChatConfirmationDialog,
  AssistantNewChatResetStatusDialog,
} from './AssistantCreationHoldControls';
import { AssistantMessageActionsSheet } from './AssistantMessageReactionsBar';
import { AssistantReportSheet } from './AssistantReportSheet';
import { AssistantRichComposer } from './AssistantRichComposer';
import { AssistantRichMessageCard } from './AssistantRichMessageCard';
import { AssistantScrollToNewestOverlay } from './AssistantScrollToNewestOverlay';
import type {
  AssistantChatAttachment,
  AssistantChatPermissions,
  AssistantNewChatResetOutcome,
  AssistantRenderUiAction,
  AssistantRenderUiTasksInsight,
  AssistantRenderUiTimeStats,
  AssistantRichMessage,
  AssistantStarterPrompt,
  AssistantStreamPiece,
  AssistantVoiceCaptureViewState,
  MiraReportReason,
} from './chatTypes';
import type { SubscribeAppHidden } from './appHidden';
import { resolveSafeToolUrl } from './toolUrl';
import { useAssistantChatWorkspaceState } from './useAssistantChatWorkspaceState';

const IDLE_VOICE_STATE: AssistantVoiceCaptureViewState = {
  status: 'idle',
  seconds: 0,
  levels: [],
  error: null,
};

const DEFAULT_PERMISSIONS: AssistantChatPermissions = {
  canManage: false,
  canAttach: false,
  canVoice: false,
  canReact: false,
  canReply: false,
  canReport: false,
  canStartNewChat: false,
  canViewHistory: false,
};

export interface AssistantChatWorkspaceProps {
  /** Required account + workspace key; resets drafts, attachments, sheets, scroll, and stream on change. */
  scopeKey: string;
  /** Active conversation identifier; changing it starts fresh without prior draft/stream/sheet state. */
  conversationId?: string | null;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  assistantName?: string;
  actorId?: string | null;
  isLocalMode?: boolean;
  cameraSupported?: boolean;
  creationOutcomeUnknown?: boolean;
  unresolvedCreationAttemptId?: string | null;
  isStreaming?: boolean;
  /** Active request id for incoming stream pieces; late pieces for other requests are ignored. */
  activeStreamRequestId?: string | null;
  /** Latest incoming stream piece applied incrementally. */
  incomingStreamPiece?: AssistantStreamPiece | null;
  messages: readonly AssistantRichMessage[];
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  starterPrompts?: readonly AssistantStarterPrompt[];
  composerAttachments?: readonly AssistantChatAttachment[];
  voiceState?: AssistantVoiceCaptureViewState;
  permissions?: Partial<AssistantChatPermissions>;
  tasksInsight?: AssistantRenderUiTasksInsight | null;
  timeStats?: AssistantRenderUiTimeStats | null;
  onSendMessage?: (payload: {
    text: string;
    attachments: readonly AssistantChatAttachment[];
    replyToId: string | null;
  }) => void | Promise<void>;
  onStopStreaming?: () => void;
  onNewConversation?: (options?: {
    confirmedFromHold?: boolean;
  }) =>
    | void
    | AssistantNewChatResetOutcome
    | Promise<void | AssistantNewChatResetOutcome>;
  onOpenConversations?: () => void;
  onOpenSettings?: () => void;
  onPickFiles?: () => void | Promise<void>;
  onPickGalleryMedia?: () => void | Promise<void>;
  onCapturePhoto?: () => void | Promise<void>;
  onCaptureVideo?: () => void | Promise<void>;
  onCaptureAudio?: () => void | Promise<void>;
  onRemoveAttachment?: (attachmentId: string) => void | Promise<void>;
  onRetryAttachment?: (attachmentId: string) => void | Promise<void>;
  onClearAttachments?: () => void | Promise<void>;
  onStartVoice?: () => void | Promise<void>;
  onCancelVoice?: () => void | Promise<void>;
  onPauseVoice?: () => void | Promise<void>;
  subscribeAppHidden?: SubscribeAppHidden;
  onResumeVoice?: () => void | Promise<void>;
  onRestartVoice?: () => void | Promise<void>;
  onAttachVoice?: () => void | Promise<void>;
  onSendVoice?: () => void | Promise<void>;
  onCopyMessage?: (content: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onToggleReaction?: (
    messageId: string,
    reactionValue: string
  ) => void | Promise<void>;
  onRefreshReactions?: (messageId: string) => void | Promise<void>;
  onReportMessage?: (payload: {
    messageId: string;
    reason: MiraReportReason;
    details: string | null;
  }) => void | Promise<void>;
  onRenderUiAction?: (action: AssistantRenderUiAction) => void | Promise<void>;
  onPickRenderUiFiles?: (
    fieldKey: string
  ) => Promise<readonly string[]> | readonly string[];
  /** Readable name for an id in a render_ui confirmation dialog, such as a wallet or category. */
  resolveFieldName?: (fieldKey: string, value: string) => string | null;
  onOpenToolUrl?: (url: string, host: string) => void | Promise<void>;
  onDismissCreationHold?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
}

/**
 * Complete Mira chat workspace integrating `mira-chat` features on top of `fix-assistant`
 * and `chat-thread`: attachments, inline voice controls, formatted answers + Mermaid source,
 * render_ui with mutation confirmation, chunked streaming with stale-chunk fencing,
 * reactions & message actions, scroll-to-newest follower, and history/new-chat hold flows.
 */
export function AssistantChatWorkspace({
  scopeKey,
  conversationId = null,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  assistantName = 'Mira',
  actorId = null,
  isLocalMode = false,
  cameraSupported = true,
  creationOutcomeUnknown = false,
  unresolvedCreationAttemptId = null,
  isStreaming = false,
  activeStreamRequestId = null,
  incomingStreamPiece = null,
  messages,
  isOwnMediaUrl,
  starterPrompts = [],
  composerAttachments = [],
  voiceState = IDLE_VOICE_STATE,
  permissions: partialPermissions,
  tasksInsight = null,
  timeStats = null,
  onSendMessage,
  onStopStreaming,
  onNewConversation,
  onOpenConversations,
  onOpenSettings,
  onPickFiles,
  onPickGalleryMedia,
  onCapturePhoto,
  onCaptureVideo,
  onCaptureAudio,
  onRemoveAttachment,
  onRetryAttachment,
  onClearAttachments,
  onStartVoice,
  onCancelVoice,
  onPauseVoice,
  subscribeAppHidden,
  onResumeVoice,
  onRestartVoice,
  onAttachVoice,
  onSendVoice,
  onCopyMessage,
  onRetryMessage,
  onToggleReaction,
  onRefreshReactions,
  onReportMessage,
  onRenderUiAction,
  onPickRenderUiFiles,
  resolveFieldName,
  onOpenToolUrl,
  onDismissCreationHold,
  onBack,
  onRetry,
}: AssistantChatWorkspaceProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const perms: AssistantChatPermissions = {
    ...DEFAULT_PERMISSIONS,
    ...partialPermissions,
  };
  const resolvedName = assistantName.trim() || 'Mira';

  const ws = useAssistantChatWorkspaceState({
    scopeKey,
    conversationId,
    status,
    offline,
    locale,
    isLocalMode,
    creationOutcomeUnknown,
    activeStreamRequestId,
    incomingStreamPiece,
    messages,
    composerAttachments,
    voiceState,
    perms,
    onCancelVoice,
    onPauseVoice,
    onSendMessage,
    onNewConversation,
    onReportMessage,
    onOpenToolUrl,
    onBack,
    subscribeAppHidden,
  });

  const askPlaceholder = assistantName.trim()
    ? formatMessage(m.assistantAskName, { name: resolvedName }, locale)
    : m.assistantAskPlaceholder;

  const actionsSelectedReactions = useMemo(() => {
    if (!ws.actionsMessage?.reactions || !actorId) return [];
    return ws.actionsMessage.reactions
      .filter((r) => r.userIds.includes(actorId))
      .map((r) => r.emoji);
  }, [ws.actionsMessage, actorId]);

  return (
    <Screen
      title={ws.isNoPermission ? m.navAssistant : resolvedName}
      onBack={onBack ? ws.handleBackPress : undefined}
      backLabel={m.navBack}
      avoidKeyboard
      headerRight={
        ws.isNoPermission ? null : (
          <View style={[styles.row, { gap: theme.space['1'] }]}>
            {perms.canViewHistory && onOpenConversations ? (
              <IconButton
                testID="assistant-open-conversations"
                icon="chatbubbles-outline"
                variant="surface"
                accessibilityLabel={m.assistantConversationsTitle}
                onPress={onOpenConversations}
              />
            ) : null}
            {perms.canStartNewChat && onNewConversation ? (
              <IconButton
                testID="assistant-new-chat"
                icon="add"
                variant="surface"
                disabled={
                  (offline && !isLocalMode) ||
                  status === 'loading' ||
                  ws.newChatLock.isLocked
                }
                accessibilityLabel={m.assistantNewConversation}
                onPress={ws.handleHeaderNewChatPress}
              />
            ) : null}
            {onOpenSettings ? (
              <IconButton
                testID="assistant-open-settings"
                icon="settings-outline"
                variant="surface"
                accessibilityLabel={m.assistantSettingsTitle}
                onPress={onOpenSettings}
              />
            ) : null}
          </View>
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          ws.displayedMessages.length > 0 || starterPrompts.length > 0
        }
        errorBanner={errorBanner}
        emptyIcon="sparkles-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantHistoryEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={styles.flex}>
          <View style={styles.flex}>
            <ScrollView
              ref={ws.scrollViewRef}
              testID="assistant-transcript-scroll"
              keyboardShouldPersistTaps="handled"
              scrollEventThrottle={16}
              onTouchStart={ws.onPointerDown}
              onTouchEnd={ws.onPointerUp}
              onTouchCancel={ws.onPointerUp}
              onScrollBeginDrag={ws.onBeginDrag}
              onScroll={ws.handleScroll}
              onScrollEndDrag={ws.handleScrollEnd}
              onMomentumScrollEnd={ws.handleScrollEnd}
              onContentSizeChange={ws.handleContentSizeChange}
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['3'],
                gap: theme.space['3'],
              }}
            >
              {isLocalMode ? (
                <Badge label={m.assistantLocalTextOnly} tone="teal" />
              ) : null}

              {!isLocalMode ? (
                <AssistantCreationHoldBanner
                  scopeKey={scopeKey}
                  attemptId={unresolvedCreationAttemptId}
                  visible={creationOutcomeUnknown && conversationId === null}
                  locale={locale}
                  offline={offline}
                  canViewHistory={perms.canViewHistory}
                  canStartNewChat={perms.canStartNewChat}
                  onCheckHistory={onOpenConversations}
                  onStartNewChat={() => ws.runNewConversation(true)}
                  onDismiss={onDismissCreationHold}
                />
              ) : null}

              {ws.sendError ? (
                <Banner
                  testID="assistant-send-error"
                  title={ws.sendError}
                  tone="error"
                />
              ) : null}

              {ws.displayedMessages.length === 0 ? (
                <View style={{ gap: theme.space['3'] }}>
                  <Text variant="heading">
                    {formatMessage(
                      m.assistantEmptyGreeting,
                      { name: resolvedName },
                      locale
                    )}
                  </Text>
                  {starterPrompts.map((starter) => (
                    <Card
                      key={starter.id}
                      testID={`assistant-starter-${starter.id}`}
                      onPress={
                        perms.canManage
                          ? () => ws.setDraftText(starter.prompt)
                          : undefined
                      }
                    >
                      <Text variant="ui-sm">{starter.title}</Text>
                      <Text variant="small" tone="muted">
                        {starter.caption}
                      </Text>
                    </Card>
                  ))}
                </View>
              ) : (
                ws.displayedMessages.map((item) => (
                  <AssistantRichMessageCard
                    key={`${scopeKey}:${conversationId ?? 'new'}:${item.id}`}
                    scopeKey={scopeKey}
                    conversationId={conversationId}
                    message={item}
                    isOwnMediaUrl={isOwnMediaUrl}
                    locale={locale}
                    assistantName={resolvedName}
                    actorId={actorId}
                    canManage={perms.canManage}
                    canReact={perms.canReact && !isLocalMode}
                    offline={offline}
                    retryDisabled={ws.sendBlocked}
                    tasksInsight={tasksInsight}
                    timeStats={timeStats}
                    onOpenActions={ws.setActionsMessage}
                    onToggleReaction={onToggleReaction}
                    onRefreshReactions={onRefreshReactions}
                    onRetryMessage={onRetryMessage}
                    onRetryAttachment={onRetryAttachment}
                    onOpenDocument={onOpenToolUrl}
                    onRequestOpenLink={
                      onOpenToolUrl ? ws.handleRequestToolLink : undefined
                    }
                    onRenderUiAction={onRenderUiAction}
                    onPickRenderUiFiles={onPickRenderUiFiles}
                    resolveFieldName={resolveFieldName}
                  />
                ))
              )}
            </ScrollView>

            <AssistantScrollToNewestOverlay
              visible={ws.scrollFollower.showJumpToNewest}
              locale={locale}
              onPress={ws.handleJumpToNewest}
            />
          </View>

          {perms.canManage && onSendMessage ? (
            <AssistantRichComposer
              scopeKey={scopeKey}
              conversationId={conversationId}
              locale={locale}
              isLocalMode={isLocalMode}
              offline={offline}
              isStreaming={isStreaming || ws.streamState.status === 'streaming'}
              sending={ws.sendLock.isLocked}
              sendDisabled={ws.sendBlocked}
              canAttach={perms.canAttach}
              canVoice={perms.canVoice}
              askPlaceholder={askPlaceholder}
              draftText={ws.draftText}
              replyTarget={ws.replyTarget}
              attachments={composerAttachments}
              voiceState={voiceState}
              onChangeDraft={(next) => {
                ws.setSendError(null);
                ws.setDraftText(next);
              }}
              onCancelReply={() => ws.setReplyTarget(null)}
              onOpenAttachmentSheet={
                onPickFiles || onPickGalleryMedia
                  ? () => ws.setAttachmentSheetOpen(true)
                  : undefined
              }
              onRemoveAttachment={onRemoveAttachment}
              onRetryAttachment={onRetryAttachment}
              onOpenDocument={onOpenToolUrl}
              onStartVoice={onStartVoice}
              onCancelVoice={onCancelVoice}
              onPauseVoice={onPauseVoice}
              onResumeVoice={onResumeVoice}
              onRestartVoice={onRestartVoice}
              onAttachVoice={onAttachVoice}
              onSendVoice={onSendVoice}
              onSend={ws.handleSend}
              onStopStreaming={onStopStreaming}
            />
          ) : null}
        </View>
      </ScreenStateGate>

      <AssistantAttachmentSheet
        scopeKey={scopeKey}
        conversationId={conversationId}
        visible={!ws.isNoPermission && !isLocalMode && ws.attachmentSheetOpen}
        locale={locale}
        hasAttachments={composerAttachments.length > 0}
        offline={offline}
        onClose={() => ws.setAttachmentSheetOpen(false)}
        onPickFiles={onPickFiles ?? (() => undefined)}
        onPickGalleryMedia={onPickGalleryMedia ?? (() => undefined)}
        onOpenCapture={
          onCapturePhoto || onCaptureVideo || onCaptureAudio
            ? () => ws.setCaptureSheetOpen(true)
            : undefined
        }
        onClearAttachments={onClearAttachments}
      />

      <AssistantCaptureSheet
        scopeKey={scopeKey}
        conversationId={conversationId}
        visible={!ws.isNoPermission && !isLocalMode && ws.captureSheetOpen}
        locale={locale}
        cameraSupported={cameraSupported}
        offline={offline}
        onClose={() => ws.setCaptureSheetOpen(false)}
        onCapturePhoto={onCapturePhoto}
        onCaptureVideo={onCaptureVideo}
        onCaptureAudio={onCaptureAudio}
      />

      <AssistantMessageActionsSheet
        scopeKey={scopeKey}
        conversationId={conversationId}
        visible={!ws.isNoPermission && ws.actionsMessage !== null}
        messageId={ws.actionsMessage?.id ?? null}
        locale={locale}
        isPersisted={Boolean(ws.actionsMessage?.isPersisted)}
        offline={offline}
        canCopy={Boolean(
          onCopyMessage && (ws.actionsMessage?.content.trim().length ?? 0) > 0
        )}
        canReply={!isLocalMode && perms.canManage && perms.canReply}
        canReact={!isLocalMode && perms.canReact}
        canRefreshReactions={Boolean(
          ws.actionsMessage?.reactionRefreshRequired
        )}
        canReport={
          !isLocalMode &&
          perms.canReport &&
          ws.actionsMessage?.role === 'assistant' &&
          Boolean(ws.actionsMessage?.canReport) &&
          Boolean(onReportMessage)
        }
        selectedReactionValues={actionsSelectedReactions}
        onClose={() => ws.setActionsMessage(null)}
        onCopy={() => {
          if (ws.actionsMessage && onCopyMessage) {
            onCopyMessage(ws.actionsMessage.content);
          }
        }}
        onReply={() => {
          if (ws.actionsMessage) ws.setReplyTarget(ws.actionsMessage);
        }}
        onReact={
          ws.actionsMessage && onToggleReaction
            ? (value) => onToggleReaction(ws.actionsMessage!.id, value)
            : undefined
        }
        onRefreshReactions={
          ws.actionsMessage && onRefreshReactions
            ? () => onRefreshReactions(ws.actionsMessage!.id)
            : undefined
        }
        onReport={() => {
          if (ws.actionsMessage && !offline) {
            ws.resetReportState();
            ws.setReportingMessage(ws.actionsMessage);
          }
        }}
      />

      <AssistantReportSheet
        visible={!ws.isNoPermission && ws.reportingMessage !== null}
        locale={locale}
        reason={ws.reportReason}
        details={ws.reportDetails}
        submitting={ws.reportLock.isLocked}
        offline={offline}
        error={ws.reportError}
        onChangeReason={(next) => {
          ws.setReportError(null);
          ws.setReportReason(next);
        }}
        onChangeDetails={(next) => {
          ws.setReportError(null);
          ws.setReportDetails(next);
        }}
        onSubmit={ws.handleReportSubmit}
        onClose={() => {
          if (ws.reportLock.isLocked) return;
          if (ws.reportDetails.trim().length > 0) {
            ws.setConfirmDiscardReport(true);
            return;
          }
          ws.resetReportState();
        }}
      />

      <AssistantNewChatConfirmationDialog
        scopeKey={scopeKey}
        conversationId={conversationId}
        visible={!ws.isNoPermission && ws.newChatDialogOpen}
        locale={locale}
        canViewHistory={perms.canViewHistory}
        onCancel={() => ws.setNewChatDialogOpen(false)}
        onInspectHistory={() => onOpenConversations?.()}
        onConfirmNewChat={() => ws.runNewConversation(true)}
      />

      <AssistantNewChatResetStatusDialog
        scopeKey={scopeKey}
        conversationId={conversationId}
        visible={!ws.isNoPermission && ws.resetStatusMessage !== null}
        message={ws.resetStatusMessage}
        locale={locale}
        onDone={() => ws.setResetStatusMessage(null)}
        onInspectHistory={() => {
          ws.setResetStatusMessage(null);
          onOpenConversations?.();
        }}
      />

      <AssistantConversationDialogs
        locale={locale}
        isNoPermission={ws.isNoPermission}
        pendingToolLink={ws.pendingToolLink}
        confirmDiscardBack={ws.confirmDiscardBack}
        confirmDiscardReport={ws.confirmDiscardReport}
        onConfirmToolLink={() => {
          if (!ws.pendingToolLink || !onOpenToolUrl) {
            ws.setPendingToolLink(null);
            return;
          }
          const verified = resolveSafeToolUrl(ws.pendingToolLink.href);
          ws.setPendingToolLink(null);
          if (verified) void onOpenToolUrl(verified.href, verified.host);
        }}
        onCancelToolLink={() => ws.setPendingToolLink(null)}
        onConfirmDiscardBack={() => {
          ws.setConfirmDiscardBack(false);
          ws.cancelVoiceOnce();
          onBack?.();
        }}
        onCancelDiscardBack={() => ws.setConfirmDiscardBack(false)}
        onConfirmDiscardReport={ws.resetReportState}
        onCancelDiscardReport={() => ws.setConfirmDiscardReport(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
