import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { AssistantComposerBar } from './AssistantComposerBar';
import { AssistantConversationDialogs } from './AssistantConversationDialogs';
import { AssistantMessageCard } from './AssistantMessageCard';
import { AssistantReportSheet } from './AssistantReportSheet';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';
import type {
  AssistantMessageItem,
  AssistantModelOption,
  AssistantStarterPrompt,
  MiraReportReason,
} from './types';

export interface AssistantConversationScreenProps {
  /** Account + workspace key; changing it clears draft, model choice, sheets, and ignores late answers. */
  scopeKey: string;
  /** Active conversation identifier; changing it starts fresh without earlier draft, reply, or report state. */
  conversationId?: string | null;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Display name supplied from assistant settings/soul. */
  assistantName?: string;
  isLocalMode?: boolean;
  creationOutcomeUnknown?: boolean;
  isStreaming?: boolean;
  messages: readonly AssistantMessageItem[];
  starterPrompts?: readonly AssistantStarterPrompt[];
  models?: readonly AssistantModelOption[];
  defaultModelId?: string | null;
  canManage?: boolean;
  onSendMessage?: (payload: {
    text: string;
    modelId: string | null;
    replyToId: string | null;
  }) => void | Promise<void>;
  onStopStreaming?: () => void;
  onNewConversation?: () => void;
  onOpenConversations?: () => void;
  /** Opens assistant settings when provided by the host navigator. */
  onOpenSettings?: () => void;
  onCopyMessage?: (content: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onReportMessage?: (payload: {
    messageId: string;
    reason: MiraReportReason;
    details: string | null;
  }) => void | Promise<void>;
  onOpenToolUrl?: (url: string) => void;
  onDismissCreationHold?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function AssistantConversationScreen({
  scopeKey,
  conversationId = null,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  assistantName = 'Mira',
  isLocalMode = false,
  creationOutcomeUnknown = false,
  isStreaming = false,
  messages,
  starterPrompts = [],
  models = [],
  defaultModelId = null,
  canManage = true,
  onSendMessage,
  onStopStreaming,
  onNewConversation,
  onOpenConversations,
  onOpenSettings,
  onCopyMessage,
  onRetryMessage,
  onReportMessage,
  onOpenToolUrl,
  onDismissCreationHold,
  onBack,
  onRetry,
  errorDescription,
}: AssistantConversationScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const sendBlocked = creationOutcomeUnknown || (offline && !isLocalMode);
  const resolvedName = assistantName.trim() || 'Mira';

  const [draftText, setDraftText] = useState('');
  const [chosenModelId, setChosenModelId] = useState<string | null>(
    defaultModelId
  );
  const [replyTarget, setReplyTarget] = useState<AssistantMessageItem | null>(
    null
  );
  const [reportingMessage, setReportingMessage] =
    useState<AssistantMessageItem | null>(null);
  const [reportReason, setReportReason] = useState<MiraReportReason | null>(
    null
  );
  const [reportDetails, setReportDetails] = useState('');
  const [reportError, setReportError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingToolLink, setPendingToolLink] = useState<SafeToolLink | null>(
    null
  );
  const [confirmDiscardBack, setConfirmDiscardBack] = useState(false);
  const [confirmDiscardReport, setConfirmDiscardReport] = useState(false);

  const epochRef = useRef(0);
  const userChoseModelRef = useRef(false);
  const defaultModelIdRef = useRef(defaultModelId);
  defaultModelIdRef.current = defaultModelId;
  const draftLatestRef = useRef(draftText);
  draftLatestRef.current = draftText;

  const sendLock = useSubmitLock();
  const reportLock = useSubmitLock();

  useEffect(() => {
    userChoseModelRef.current = false;
    setChosenModelId(defaultModelIdRef.current);
  }, [scopeKey]);

  useEffect(() => {
    epochRef.current += 1;
    setDraftText('');
    setReplyTarget(null);
    setReportingMessage(null);
    setReportReason(null);
    setReportDetails('');
    setReportError(null);
    setSendError(null);
    setPendingToolLink(null);
    setConfirmDiscardBack(false);
    setConfirmDiscardReport(false);
  }, [scopeKey, conversationId]);

  useEffect(() => {
    if (status === 'no-permission') {
      setReportingMessage(null);
      setPendingToolLink(null);
      setConfirmDiscardBack(false);
      setConfirmDiscardReport(false);
    }
  }, [status]);

  useEffect(() => {
    if (!userChoseModelRef.current && defaultModelId) {
      setChosenModelId(defaultModelId);
    }
  }, [defaultModelId]);

  const handleBackPress = useCallback(() => {
    if (!onBack) return;
    if (!isNoPermission && draftLatestRef.current.trim().length > 0) {
      setConfirmDiscardBack(true);
      return;
    }
    onBack();
  }, [isNoPermission, onBack]);

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (
          reportingMessage !== null ||
          pendingToolLink !== null ||
          confirmDiscardBack ||
          confirmDiscardReport
        ) {
          return false;
        }
        if (!isNoPermission && draftLatestRef.current.trim().length > 0) {
          setConfirmDiscardBack(true);
          return true;
        }
        return false;
      }
    );
    return () => subscription.remove();
  }, [
    confirmDiscardBack,
    confirmDiscardReport,
    isNoPermission,
    onBack,
    pendingToolLink,
    reportingMessage,
  ]);

  const modelOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      models
        .filter((item) => !item.locked || item.id === chosenModelId)
        .map((item) => ({
          value: item.id,
          label: item.label,
          description: item.provider,
        })),
    [models, chosenModelId]
  );

  const handleSend = () => {
    if (isNoPermission || !canManage || !onSendMessage || sendBlocked) return;
    const raw = draftLatestRef.current;
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    const activeReplyId = isLocalMode ? null : (replyTarget?.id ?? null);
    const capturedEpoch = epochRef.current;
    setSendError(null);
    sendLock.run(async () => {
      try {
        await onSendMessage({
          text: trimmed,
          modelId: chosenModelId,
          replyToId: activeReplyId,
        });
        if (epochRef.current !== capturedEpoch) return;
        if (draftLatestRef.current === raw) {
          setDraftText('');
          setReplyTarget(null);
        }
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setSendError(m.commonSomethingWentWrong);
      }
    });
  };

  const resetReportState = () => {
    setReportingMessage(null);
    setReportReason(null);
    setReportDetails('');
    setReportError(null);
    setConfirmDiscardReport(false);
  };

  const handleStartReport = (message: AssistantMessageItem) => {
    if (isNoPermission || offline || !onReportMessage) return;
    resetReportState();
    setReportingMessage(message);
  };

  const handleRequestCloseReport = () => {
    if (reportLock.isLocked) return;
    if (reportDetails.trim().length > 0) {
      setConfirmDiscardReport(true);
      return;
    }
    resetReportState();
  };

  const handleReportSubmit = () => {
    if (
      isNoPermission ||
      offline ||
      !reportingMessage ||
      !onReportMessage ||
      reportReason === null
    ) {
      return;
    }
    const targetId = reportingMessage.id;
    const chosenReason = reportReason;
    const trimmedDetails = reportDetails.trim();
    const capturedEpoch = epochRef.current;
    setReportError(null);
    reportLock.run(async () => {
      try {
        await onReportMessage({
          messageId: targetId,
          reason: chosenReason,
          details: trimmedDetails.length > 0 ? trimmedDetails : null,
        });
        if (epochRef.current !== capturedEpoch) return;
        resetReportState();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setReportError(m.miraReportFailed);
      }
    });
  };

  const handleRequestToolLink = (link: SafeToolLink) => {
    if (isNoPermission || !onOpenToolUrl) return;
    const verified = resolveSafeToolUrl(link.href);
    if (!verified) return;
    setPendingToolLink(verified);
  };

  const askPlaceholder = assistantName.trim()
    ? formatMessage(m.assistantAskName, { name: resolvedName }, locale)
    : m.assistantAskPlaceholder;

  return (
    <Screen
      title={isNoPermission ? m.navAssistant : resolvedName}
      onBack={onBack ? handleBackPress : undefined}
      backLabel={m.navBack}
      avoidKeyboard
      headerRight={
        isNoPermission ? null : (
          <View style={[styles.row, { gap: theme.space['1'] }]}>
            {onOpenConversations ? (
              <IconButton
                testID="assistant-open-conversations"
                icon="chatbubbles-outline"
                variant="surface"
                accessibilityLabel={m.assistantConversationsTitle}
                onPress={onOpenConversations}
              />
            ) : null}
            {canManage && onNewConversation ? (
              <IconButton
                testID="assistant-new-chat"
                icon="add"
                variant="surface"
                disabled={(offline && !isLocalMode) || status === 'loading'}
                accessibilityLabel={m.assistantNewConversation}
                onPress={onNewConversation}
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
        hasSavedContent={messages.length > 0 || starterPrompts.length > 0}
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
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['3'],
            }}
          >
            {isLocalMode ? (
              <Badge label={m.assistantLocalTextOnly} tone="teal" />
            ) : null}

            {creationOutcomeUnknown ? (
              <Banner
                testID="assistant-creation-hold-banner"
                title={m.assistantCreationHoldBannerMessage}
                tone="warning"
                actionLabel={
                  onDismissCreationHold
                    ? m.assistantCreationHoldDismiss
                    : undefined
                }
                onAction={onDismissCreationHold}
              />
            ) : null}

            {sendError ? (
              <Banner
                testID="assistant-send-error"
                title={sendError}
                tone="error"
              />
            ) : null}

            {messages.length === 0 ? (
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
                      canManage ? () => setDraftText(starter.prompt) : undefined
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
              messages.map((item) => (
                <AssistantMessageCard
                  key={`${scopeKey}:${conversationId ?? 'new'}:${item.id}`}
                  message={item}
                  locale={locale}
                  assistantName={resolvedName}
                  canManage={canManage}
                  retryDisabled={sendBlocked}
                  reportDisabled={offline}
                  onCopy={onCopyMessage}
                  onReply={isLocalMode ? undefined : setReplyTarget}
                  onRetryMessage={onRetryMessage}
                  onReportMessage={
                    onReportMessage ? handleStartReport : undefined
                  }
                  onOpenToolLink={
                    onOpenToolUrl ? handleRequestToolLink : undefined
                  }
                />
              ))
            )}
          </ScrollView>

          {canManage && onSendMessage ? (
            <AssistantComposerBar
              locale={locale}
              isLocalMode={isLocalMode}
              offline={offline}
              isStreaming={isStreaming}
              sending={sendLock.isLocked}
              sendDisabled={sendBlocked}
              askPlaceholder={askPlaceholder}
              draftText={draftText}
              replyTarget={replyTarget}
              modelOptions={modelOptions}
              chosenModelId={chosenModelId}
              onChangeDraft={setDraftText}
              onCancelReply={() => setReplyTarget(null)}
              onSelectModel={(next) => {
                userChoseModelRef.current = true;
                setChosenModelId(next);
              }}
              onSend={handleSend}
              onStopStreaming={onStopStreaming}
            />
          ) : null}
        </View>
      </ScreenStateGate>

      <AssistantReportSheet
        visible={!isNoPermission && reportingMessage !== null}
        locale={locale}
        reason={reportReason}
        details={reportDetails}
        submitting={reportLock.isLocked}
        offline={offline}
        error={reportError}
        onChangeReason={(next) => {
          setReportError(null);
          setReportReason(next);
        }}
        onChangeDetails={(next) => {
          setReportError(null);
          setReportDetails(next);
        }}
        onSubmit={handleReportSubmit}
        onClose={handleRequestCloseReport}
      />

      <AssistantConversationDialogs
        locale={locale}
        isNoPermission={isNoPermission}
        pendingToolLink={pendingToolLink}
        confirmDiscardBack={confirmDiscardBack}
        confirmDiscardReport={confirmDiscardReport}
        onConfirmToolLink={() => {
          if (!pendingToolLink || !onOpenToolUrl) {
            setPendingToolLink(null);
            return;
          }
          const verified = resolveSafeToolUrl(pendingToolLink.href);
          setPendingToolLink(null);
          if (verified) onOpenToolUrl(verified.href);
        }}
        onCancelToolLink={() => setPendingToolLink(null)}
        onConfirmDiscardBack={() => {
          setConfirmDiscardBack(false);
          onBack?.();
        }}
        onCancelDiscardBack={() => setConfirmDiscardBack(false)}
        onConfirmDiscardReport={resetReportState}
        onCancelDiscardReport={() => setConfirmDiscardReport(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
