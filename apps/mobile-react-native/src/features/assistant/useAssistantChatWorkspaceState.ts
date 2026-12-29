import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { useSubmitLock, type ScreenStatus } from '../../ui';
import { subscribeAppStateHidden, type SubscribeAppHidden } from './appHidden';
import { assistantNewChatResetMessage } from './AssistantCreationHoldControls';
import { validateAttachmentsBeforeSend } from './assistantAttachments';
import {
  createInitialAssistantScrollFollower,
  handleFollowerBeginDrag,
  handleFollowerContentGrowth,
  handleFollowerPointerDown,
  handleFollowerPointerUp,
  handleFollowerResume,
  handleFollowerScroll,
  handleFollowerScrollEnd,
  type AssistantScrollMetrics,
} from './assistantScrollFollower';
import {
  applyAssistantStreamPiece,
  createInitialAssistantStreamState,
  getStreamReadableText,
  hasReadableStreamContent,
} from './assistantStreamState';
import type {
  AssistantChatAttachment,
  AssistantChatPermissions,
  AssistantNewChatResetOutcome,
  AssistantRichMessage,
  AssistantStreamPiece,
  AssistantStreamState,
  AssistantVoiceCaptureViewState,
  MiraReportReason,
  SafeToolLink,
} from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export interface UseAssistantChatWorkspaceStateOptions {
  scopeKey: string;
  conversationId: string | null;
  status: ScreenStatus;
  offline: boolean;
  locale: Locale;
  isLocalMode: boolean;
  creationOutcomeUnknown: boolean;
  activeStreamRequestId: string | null;
  incomingStreamPiece: AssistantStreamPiece | null;
  messages: readonly AssistantRichMessage[];
  composerAttachments: readonly AssistantChatAttachment[];
  voiceState: AssistantVoiceCaptureViewState;
  perms: AssistantChatPermissions;
  onCancelVoice?: () => void | Promise<void>;
  onPauseVoice?: () => void | Promise<void>;
  onSendMessage?: (payload: {
    text: string;
    attachments: readonly AssistantChatAttachment[];
    replyToId: string | null;
  }) => void | Promise<void>;
  onNewConversation?: (options?: {
    confirmedFromHold?: boolean;
  }) =>
    | void
    | AssistantNewChatResetOutcome
    | Promise<void | AssistantNewChatResetOutcome>;
  onReportMessage?: (payload: {
    messageId: string;
    reason: MiraReportReason;
    details: string | null;
  }) => void | Promise<void>;
  onOpenToolUrl?: (url: string, host: string) => void | Promise<void>;
  onBack?: () => void;
  subscribeAppHidden?: SubscribeAppHidden;
}

export function useAssistantChatWorkspaceState(
  opts: UseAssistantChatWorkspaceStateOptions
) {
  const {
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
    subscribeAppHidden = subscribeAppStateHidden,
  } = opts;

  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const sendBlocked = creationOutcomeUnknown || (offline && !isLocalMode);

  const [draftText, setDraftText] = useState('');
  const [replyTarget, setReplyTarget] = useState<AssistantRichMessage | null>(
    null
  );
  const [actionsMessage, setActionsMessage] =
    useState<AssistantRichMessage | null>(null);
  const [reportingMessage, setReportingMessage] =
    useState<AssistantRichMessage | null>(null);
  const [reportReason, setReportReason] = useState<MiraReportReason | null>(
    null
  );
  const [reportDetails, setReportDetails] = useState('');
  const [reportError, setReportError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingToolLink, setPendingToolLink] = useState<SafeToolLink | null>(
    null
  );
  const [attachmentSheetOpen, setAttachmentSheetOpen] = useState(false);
  const [captureSheetOpen, setCaptureSheetOpen] = useState(false);
  const [newChatDialogOpen, setNewChatDialogOpen] = useState(false);
  const [resetStatusMessage, setResetStatusMessage] = useState<string | null>(
    null
  );
  const [confirmDiscardBack, setConfirmDiscardBack] = useState(false);
  const [confirmDiscardReport, setConfirmDiscardReport] = useState(false);
  const [scrollFollower, setScrollFollower] = useState(
    createInitialAssistantScrollFollower
  );
  const [streamState, setStreamState] = useState<AssistantStreamState>(() =>
    createInitialAssistantStreamState(
      scopeKey,
      conversationId,
      activeStreamRequestId
    )
  );

  const epochRef = useRef(0);
  const draftLatestRef = useRef(draftText);
  draftLatestRef.current = draftText;
  const attachmentsLatestRef = useRef(composerAttachments);
  attachmentsLatestRef.current = composerAttachments;
  const scrollViewRef = useRef<ScrollView>(null);
  const lastOffsetYRef = useRef(0);
  const metricsRef = useRef<AssistantScrollMetrics>({
    offsetY: 0,
    contentHeight: 0,
    viewportHeight: 0,
  });

  const sendLock = useSubmitLock();
  const reportLock = useSubmitLock();
  const newChatLock = useSubmitLock();

  const voiceLatestRef = useRef({
    status: voiceState.status,
    onCancelVoice,
    onPauseVoice,
  });
  voiceLatestRef.current = {
    status: voiceState.status,
    onCancelVoice,
    onPauseVoice,
  };
  const voiceCancelDispatchedRef = useRef(false);
  const prevScopeRef = useRef({ scopeKey, conversationId });

  useEffect(() => {
    if (voiceState.status === 'idle') {
      voiceCancelDispatchedRef.current = false;
    }
  }, [voiceState.status]);

  const cancelVoiceOnce = useCallback(() => {
    const latest = voiceLatestRef.current;
    if (latest.status === 'idle' || voiceCancelDispatchedRef.current) return;
    voiceCancelDispatchedRef.current = true;
    void Promise.resolve(latest.onCancelVoice?.()).catch(() => undefined);
  }, []);

  useEffect(() => {
    return () => {
      cancelVoiceOnce();
    };
  }, [cancelVoiceOnce]);

  useEffect(() => {
    return subscribeAppHidden(() => {
      const latest = voiceLatestRef.current;
      if (latest.status === 'recording') {
        void Promise.resolve(latest.onPauseVoice?.()).catch(() => undefined);
      } else if (latest.status === 'starting') {
        cancelVoiceOnce();
      }
    });
  }, [cancelVoiceOnce, subscribeAppHidden]);

  useEffect(() => {
    const prev = prevScopeRef.current;
    if (prev.scopeKey !== scopeKey || prev.conversationId !== conversationId) {
      prevScopeRef.current = { scopeKey, conversationId };
      cancelVoiceOnce();
    }
    epochRef.current += 1;
    setDraftText('');
    setReplyTarget(null);
    setActionsMessage(null);
    setReportingMessage(null);
    setReportReason(null);
    setReportDetails('');
    setReportError(null);
    setSendError(null);
    setPendingToolLink(null);
    setAttachmentSheetOpen(false);
    setCaptureSheetOpen(false);
    setNewChatDialogOpen(false);
    setResetStatusMessage(null);
    setConfirmDiscardBack(false);
    setConfirmDiscardReport(false);
    setScrollFollower(createInitialAssistantScrollFollower());
    lastOffsetYRef.current = 0;
    setStreamState(
      createInitialAssistantStreamState(
        scopeKey,
        conversationId,
        activeStreamRequestId
      )
    );
  }, [scopeKey, conversationId, cancelVoiceOnce]);

  useEffect(() => {
    if (isLocalMode) {
      cancelVoiceOnce();
    }
  }, [isLocalMode, cancelVoiceOnce]);

  useEffect(() => {
    if (
      status === 'no-permission' ||
      status === 'error' ||
      !perms.canManage ||
      !perms.canVoice
    ) {
      cancelVoiceOnce();
    }
    if (status === 'no-permission') {
      setActionsMessage(null);
      setReportingMessage(null);
      setPendingToolLink(null);
      setAttachmentSheetOpen(false);
      setCaptureSheetOpen(false);
      setNewChatDialogOpen(false);
      setResetStatusMessage(null);
      setConfirmDiscardBack(false);
      setConfirmDiscardReport(false);
    }
  }, [status, perms.canManage, perms.canVoice, cancelVoiceOnce]);

  useEffect(() => {
    setStreamState((prev) => {
      if (
        prev.scopeKey === scopeKey &&
        prev.conversationId === conversationId &&
        prev.requestId === activeStreamRequestId
      ) {
        return prev;
      }
      return createInitialAssistantStreamState(
        scopeKey,
        conversationId,
        activeStreamRequestId
      );
    });
  }, [scopeKey, conversationId, activeStreamRequestId]);

  useEffect(() => {
    if (!incomingStreamPiece) return;
    setStreamState((prev) =>
      applyAssistantStreamPiece(prev, incomingStreamPiece)
    );
  }, [incomingStreamPiece]);

  const hasUnsavedDraft = useCallback(
    () =>
      !isNoPermission &&
      (draftLatestRef.current.trim().length > 0 ||
        attachmentsLatestRef.current.length > 0),
    [isNoPermission]
  );

  const handleBackPress = useCallback(() => {
    if (!onBack) return;
    if (hasUnsavedDraft()) {
      setConfirmDiscardBack(true);
      return;
    }
    cancelVoiceOnce();
    onBack();
  }, [cancelVoiceOnce, hasUnsavedDraft, onBack]);

  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (
        actionsMessage !== null ||
        reportingMessage !== null ||
        pendingToolLink !== null ||
        attachmentSheetOpen ||
        captureSheetOpen ||
        newChatDialogOpen ||
        resetStatusMessage !== null ||
        confirmDiscardBack ||
        confirmDiscardReport
      ) {
        return false;
      }
      if (hasUnsavedDraft()) {
        setConfirmDiscardBack(true);
        return true;
      }
      cancelVoiceOnce();
      return false;
    });
    return () => sub.remove();
  }, [
    actionsMessage,
    attachmentSheetOpen,
    cancelVoiceOnce,
    captureSheetOpen,
    confirmDiscardBack,
    confirmDiscardReport,
    hasUnsavedDraft,
    newChatDialogOpen,
    onBack,
    pendingToolLink,
    reportingMessage,
    resetStatusMessage,
  ]);

  const displayedMessages = useMemo<readonly AssistantRichMessage[]>(() => {
    if (
      streamState.scopeKey !== scopeKey ||
      streamState.conversationId !== conversationId ||
      !hasReadableStreamContent(streamState.parts)
    ) {
      return messages;
    }
    const streamId =
      streamState.messageId ?? `stream-${streamState.requestId ?? 'active'}`;
    if (messages.some((msg) => msg.id === streamId)) return messages;
    return [
      ...messages,
      {
        id: streamId,
        role: 'assistant',
        content: getStreamReadableText(streamState),
        status:
          streamState.status === 'streaming'
            ? 'streaming'
            : streamState.status === 'error'
              ? 'failed'
              : 'sent',
        parts: streamState.parts,
        interrupted: streamState.interrupted,
        isPersisted: false,
      },
    ];
  }, [conversationId, messages, scopeKey, streamState]);

  const handleRequestToolLink = useCallback(
    (link: SafeToolLink) => {
      if (isNoPermission || !onOpenToolUrl) return;
      const verified = resolveSafeToolUrl(link.href);
      if (verified) setPendingToolLink(verified);
    },
    [isNoPermission, onOpenToolUrl]
  );

  const handleSend = () => {
    if (isNoPermission || !perms.canManage || !onSendMessage || sendBlocked) {
      return;
    }
    const raw = draftLatestRef.current;
    const trimmed = raw.trim();
    const currentAttachments = isLocalMode ? [] : attachmentsLatestRef.current;

    if (!isLocalMode && currentAttachments.length > 0) {
      const check = validateAttachmentsBeforeSend(currentAttachments, locale);
      if (!check.ok) {
        setSendError(check.message);
        return;
      }
    }
    if (trimmed.length === 0 && currentAttachments.length === 0) return;

    const activeReplyId = isLocalMode ? null : (replyTarget?.id ?? null);
    const capturedEpoch = epochRef.current;
    setSendError(null);
    setScrollFollower(handleFollowerResume);

    sendLock.run(async () => {
      try {
        await onSendMessage({
          text: trimmed,
          attachments: currentAttachments,
          replyToId: activeReplyId,
        });
        if (epochRef.current !== capturedEpoch) return;
        if (draftLatestRef.current === raw) {
          setDraftText('');
          setReplyTarget(null);
        }
      } catch {
        // Failed send retains both typed text and attachments.
        if (epochRef.current !== capturedEpoch) return;
        setSendError(m.commonSomethingWentWrong);
      }
    });
  };

  const runNewConversation = (confirmedFromHold: boolean) => {
    if (isNoPermission || !perms.canStartNewChat || !onNewConversation) return;
    if (offline && !isLocalMode) return;
    const captured = epochRef.current;
    newChatLock.run(async () => {
      try {
        const outcome = await onNewConversation({ confirmedFromHold });
        if (epochRef.current !== captured) return;
        setNewChatDialogOpen(false);
        if (typeof outcome === 'string') {
          const msg = assistantNewChatResetMessage(outcome, locale);
          if (msg) setResetStatusMessage(msg);
        }
      } catch {
        if (epochRef.current !== captured) return;
        setNewChatDialogOpen(false);
        setResetStatusMessage(m.assistantNewChatResetUncertain);
      }
    });
  };

  const handleHeaderNewChatPress = () => {
    if (isNoPermission || !perms.canStartNewChat || !onNewConversation) return;
    if (creationOutcomeUnknown && !isLocalMode) {
      setNewChatDialogOpen(true);
      return;
    }
    runNewConversation(false);
  };

  const resetReportState = () => {
    setReportingMessage(null);
    setReportReason(null);
    setReportDetails('');
    setReportError(null);
    setConfirmDiscardReport(false);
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
    const captured = epochRef.current;
    setReportError(null);
    reportLock.run(async () => {
      try {
        await onReportMessage({
          messageId: targetId,
          reason: chosenReason,
          details: trimmedDetails.length > 0 ? trimmedDetails : null,
        });
        if (epochRef.current !== captured) return;
        resetReportState();
      } catch {
        if (epochRef.current !== captured) return;
        setReportError(m.miraReportFailed);
      }
    });
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const metrics: AssistantScrollMetrics = {
      offsetY: contentOffset.y,
      contentHeight: contentSize.height,
      viewportHeight: layoutMeasurement.height,
    };
    metricsRef.current = metrics;
    const previousOffsetY = lastOffsetYRef.current;
    lastOffsetYRef.current = contentOffset.y;
    setScrollFollower((prev) =>
      handleFollowerScroll(prev, { metrics, previousOffsetY })
    );
  };

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const metrics: AssistantScrollMetrics = {
      offsetY: contentOffset.y,
      contentHeight: contentSize.height,
      viewportHeight: layoutMeasurement.height,
    };
    metricsRef.current = metrics;
    lastOffsetYRef.current = contentOffset.y;
    setScrollFollower((prev) => handleFollowerScrollEnd(prev, metrics));
  };

  const handleContentSizeChange = (_width: number, height: number) => {
    const metrics: AssistantScrollMetrics = {
      ...metricsRef.current,
      contentHeight: height,
    };
    metricsRef.current = metrics;
    setScrollFollower((prev) => {
      const result = handleFollowerContentGrowth(prev, metrics);
      if (result.shouldScrollToBottom) {
        scrollViewRef.current?.scrollToEnd({ animated: false });
      }
      return result.state;
    });
  };

  const handleJumpToNewest = () => {
    setScrollFollower(handleFollowerResume);
    scrollViewRef.current?.scrollToEnd({ animated: true });
  };

  return {
    isNoPermission,
    sendBlocked,
    draftText,
    setDraftText,
    replyTarget,
    setReplyTarget,
    actionsMessage,
    setActionsMessage,
    reportingMessage,
    setReportingMessage,
    reportReason,
    setReportReason,
    reportDetails,
    setReportDetails,
    reportError,
    setReportError,
    sendError,
    setSendError,
    pendingToolLink,
    setPendingToolLink,
    attachmentSheetOpen,
    setAttachmentSheetOpen,
    captureSheetOpen,
    setCaptureSheetOpen,
    newChatDialogOpen,
    setNewChatDialogOpen,
    resetStatusMessage,
    setResetStatusMessage,
    confirmDiscardBack,
    setConfirmDiscardBack,
    confirmDiscardReport,
    setConfirmDiscardReport,
    scrollFollower,
    setScrollFollower,
    streamState,
    displayedMessages,
    scrollViewRef,
    sendLock,
    reportLock,
    newChatLock,
    cancelVoiceOnce,
    handleBackPress,
    handleRequestToolLink,
    handleSend,
    runNewConversation,
    handleHeaderNewChatPress,
    resetReportState,
    handleReportSubmit,
    handleScroll,
    handleScrollEnd,
    handleContentSizeChange,
    handleJumpToNewest,
    onPointerDown: () => setScrollFollower(handleFollowerPointerDown),
    onPointerUp: () => setScrollFollower(handleFollowerPointerUp),
    onBeginDrag: () => setScrollFollower(handleFollowerBeginDrag),
  };
}
