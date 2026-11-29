'use client';

import type { AIChat } from '@tuturuuu/types';
import { useQueryClient } from '@tanstack/react-query';
import { useChat } from '@tuturuuu/ai/react';
import type { UIMessage } from '@tuturuuu/ai/types';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { handlers as jsonRenderHandlers } from '@/components/json-render/dashboard-registry';
import {
  type CreateTransactionInput,
  useCreateTransaction,
} from '@/components/json-render/dashboard-registry/shared';
import {
  createGenerativeUIAdapter,
  useGenerativeUIStore,
} from '@/components/json-render/generative-ui-store';
import { MiraChatBottomBar } from './mira-chat-bottom-bar';
import { getGreetingKey, STORAGE_KEY_PREFIX } from './mira-chat-constants';
import { MiraChatConversation } from './mira-chat-conversation';
import {
  type MiraChatDenial,
  parseMiraChatDenial,
  restoreMiraPromptInput,
} from './mira-chat-denial';
import { MiraChatDenialBanner } from './mira-chat-denial-banner';
import { MiraChatEmptyState } from './mira-chat-empty-state';
import { MiraChatHeader } from './mira-chat-header';
import { MiraChatStreamError } from './mira-chat-stream-error';
import { MiraVoiceModeSwitcher } from './mira-voice-mode-switcher';
import { useMiraChatActions } from './use-mira-chat-actions';
import { useMiraChatAttachments } from './use-mira-chat-attachments';
import type { MiraTaskBoardContext } from './use-mira-chat-config';
import { useMiraChatConfig } from './use-mira-chat-config';
import { useMiraChatEffects } from './use-mira-chat-effects';
import { useMiraChatHotkeys } from './use-mira-chat-hotkeys';
import { useMiraChatPersistence } from './use-mira-chat-persistence';
import { useMiraLiveConversation } from './use-mira-live-conversation';
import { useMiraLatency } from './use-mira-latency';
import { useMiraMessageQueue } from './use-mira-message-queue';
import { useMiraTempAuthPrefetch } from './use-mira-temp-auth-prefetch';
import { useMiraUiActions } from './use-mira-ui-actions';

export interface MiraChatPanelProps {
  wsId: string;
  taskBoardId?: string;
  autoFocusSignal?: number;
  assistantName: string;
  userName?: string;
  userAvatarUrl?: string | null;
  workspaceContextBadge?: ReactNode;
  taskBoardContext?: MiraTaskBoardContext;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onResetPanelState?: () => void;
}

export default function MiraChatPanel({
  wsId,
  taskBoardId,
  autoFocusSignal = 0,
  assistantName,
  userName,
  userAvatarUrl,
  workspaceContextBadge,
  taskBoardContext,
  isFullscreen,
  onToggleFullscreen,
  onResetPanelState,
}: MiraChatPanelProps) {
  const timing = useMiraLatency();
  const t = useTranslations('dashboard.mira_chat');
  const greetingT = useTranslations('dashboard.greeting');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [requestDenial, setRequestDenial] = useState<MiraChatDenial | null>(
    null
  );
  const [viewOnly, setViewOnly] = useState(false);
  const [streamFailed, setStreamFailed] = useState(false);
  const lastSubmittedPromptRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const toolbarContentRef = useRef<HTMLDivElement>(null);
  const greetingKey = useMemo(() => getGreetingKey(), []);
  const generativeUIStore = useMemo(() => createGenerativeUIAdapter(), []);

  useEffect(() => {
    setRequestDenial(null);
    lastSubmittedPromptRef.current = null;
  }, [wsId]);

  const restorePrompt = useCallback((prompt: string) => {
    setInput((current) => restoreMiraPromptInput(current, prompt));
  }, []);

  useEffect(() => {
    if (autoFocusSignal === 0) return;

    const focusInput = () => {
      inputRef.current?.focus({ preventScroll: true });
    };
    const animationFrame = window.requestAnimationFrame(focusInput);
    const timer = window.setTimeout(focusInput, 180);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.clearTimeout(timer);
    };
  }, [autoFocusSignal]);

  const createTransactionMutation = useCreateTransaction();
  const createTransactionRef = useRef<
    ((params: CreateTransactionInput) => Promise<void>) | null
  >(null);
  createTransactionRef.current = async (params) => {
    await createTransactionMutation.mutateAsync(params);
  };

  const sendMessageRef = useRef<
    ((message: UIMessage) => void | Promise<boolean> | Promise<void>) | null
  >(null);
  const submitTextRef = useRef<((value: string) => void) | null>(null);

  const actionHandlers = useMemo(
    () =>
      jsonRenderHandlers(
        () => (updater: any) => {
          const prev = useGenerativeUIStore.getState().ui;
          if (typeof updater === 'function') {
            useGenerativeUIStore.setState({ ui: updater(prev) });
          } else if (updater && typeof updater === 'object') {
            useGenerativeUIStore.setState({ ui: { ...prev, ...updater } });
          }
        },
        () => ({
          ...useGenerativeUIStore.getState().ui,
          createTransaction: createTransactionRef.current,
          sendMessage: sendMessageRef.current,
          submitText: submitTextRef.current,
        })
      ),
    []
  );

  const {
    activeCreditSource,
    chatRequestBody,
    creditWsId,
    gatewayModelId,
    isPersonalDashboardWorkspace,
    model,
    personalWorkspaceId,
    setCreditSource,
    setModel,
    supportsFileInput,
    thinkingMode,
    setThinkingMode,
    setWorkspaceContextId,
    transport,
    workspaceCreditLocked,
  } = useMiraChatConfig({
    wsId,
    taskBoardContext,
    onRequestStart: timing.requestStart,
  });

  const warmTempAuth = useMiraTempAuthPrefetch(
    chatRequestBody,
    !model.disabled && !model.value.startsWith('chatgpt/'),
    panelRef
  );

  const {
    attachedFiles,
    clearAttachedFiles,
    cleanupPendingUploads,
    handleFileRemove,
    handleFilesSelected,
    messageAttachments,
    messageAttachmentsRef,
    setMessageAttachments,
    snapshotAttachmentsForMessage,
  } = useMiraChatAttachments({
    wsId,
    deleteFileFailedMessage: t('delete_file_failed'),
    textAndImagesOnly: model.value.startsWith('chatgpt/'),
  });

  const {
    chat,
    fallbackChatId,
    initialMessages,
    isRestoring,
    pendingPrompt,
    setChat,
    setFallbackChatId,
    setPendingPrompt,
    setStoredChatId,
  } = useMiraChatPersistence({
    wsId,
    setMessageAttachments,
  });

  // When restoring a chat from DB, sync the model to match what was used
  useEffect(() => {
    if (!chat?.model) return;
    // chat.model may be a gateway ID like "google/gemini-2.5-flash"
    // or a bare name like "gemini-2.5-flash"
    const gatewayId = chat.model.includes('/')
      ? chat.model
      : `google/${chat.model}`;
    const provider = gatewayId.split('/')[0] ?? 'google';
    const bareName = gatewayId.split('/').slice(1).join('/');
    setModel({
      value: gatewayId,
      label: bareName,
      provider,
    });
  }, [chat?.model, setModel]);

  const liveChatIdentity = useRef<
    | {
        wsId: string;
        localId: string;
        savedId: string;
      }
    | undefined
  >(undefined);
  const savedLiveChat = liveChatIdentity.current;
  const stableChatId =
    savedLiveChat?.wsId === wsId && savedLiveChat.savedId === chat?.id
      ? savedLiveChat.localId
      : (chat?.id ?? fallbackChatId);

  const {
    id: chatId,
    messages,
    setMessages,
    sendMessage,
    regenerate,
    status,
    stop,
  } = useChat({
    id: stableChatId,
    throttle: 0,
    generateId: () => crypto.randomUUID(),
    messages: initialMessages,
    transport,
    onFinish: ({ message }) => {
      lastSubmittedPromptRef.current = null;
      if (
        message.parts.some(
          (part) => part.type === 'text' && part.text.length > 0
        )
      )
        timing.firstText();
      timing.finish();
    },
    onError(error) {
      timing.finish();
      const denial = parseMiraChatDenial(error);
      if (denial) {
        console.error('[Mira Chat] Request denied', {
          code: denial.code,
          kind: denial.kind,
          status: denial.status,
        });
        setRequestDenial(denial);
        const lastPrompt = lastSubmittedPromptRef.current;
        if (lastPrompt) {
          restorePrompt(lastPrompt);
          lastSubmittedPromptRef.current = null;
        }
        return;
      }
      console.error('[Mira Chat] Stream failed', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      setStreamFailed(true);
    },
  });

  useEffect(() => {
    const last = messages.at(-1);
    if (
      last?.role === 'assistant' &&
      last.parts.some((part) => part.type === 'text' && part.text.length > 0)
    )
      timing.firstText();
  }, [messages, timing]);

  const { onChange: onLiveConversationChange, flush: flushLiveConversation } =
    useMiraLiveConversation({
      chatId: stableChatId,
      setMessages,
      onStarted: (id) =>
        setChat(
          (current: Partial<AIChat> | undefined) =>
            current ?? { id, is_public: false }
        ),
      onSaved: (id) => {
        if (id !== stableChatId) {
          liveChatIdentity.current = {
            wsId,
            localId: stableChatId,
            savedId: id,
          };
        }
        setChat((current: Partial<AIChat> | undefined) => ({
          is_public: false,
          ...current,
          id,
        }));
        localStorage.setItem(`${STORAGE_KEY_PREFIX}${wsId}`, id);
      },
    });

  useMiraUiActions(messages, status);

  const requestBodyForSend = useCallback(() => {
    const identity = liveChatIdentity.current;
    const savedChatId =
      identity && identity.localId === stableChatId && identity.wsId === wsId
        ? identity.savedId
        : undefined;
    return { ...chatRequestBody, ...(savedChatId && { savedChatId }) };
  }, [chatRequestBody, stableChatId, wsId]);

  const retryLastTurn = useCallback(() => {
    setStreamFailed(false);
    timing.begin();
    void regenerate({ body: requestBodyForSend() });
  }, [regenerate, requestBodyForSend, timing]);

  const sendMessageWithCurrentConfig = useCallback(
    async (message: UIMessage, isCurrent?: () => boolean) => {
      if (model.disabled) return false;
      const promptText = message.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n');
      try {
        await flushLiveConversation();
      } catch {
        if (isCurrent && !isCurrent()) return false;
        restorePrompt(promptText);
        return false;
      }
      if (isCurrent && !isCurrent()) return false;
      setRequestDenial(null);
      setStreamFailed(false);
      lastSubmittedPromptRef.current = promptText || null;
      await sendMessage(message, { body: requestBodyForSend() });
      return true;
    },
    [
      model.disabled,
      requestBodyForSend,
      sendMessage,
      flushLiveConversation,
      restorePrompt,
    ]
  );
  sendMessageRef.current = sendMessageWithCurrentConfig;

  const handleModelChange = useCallback(
    (nextModel: typeof model) => {
      if (
        nextModel.value === model.value &&
        nextModel.provider === model.provider &&
        nextModel.disabled === model.disabled
      ) {
        return;
      }
      setModel(nextModel);
      if (status === 'submitted' || status === 'streaming') stop();
    },
    [model, setModel, status, stop]
  );

  const handleThinkingModeChange = useCallback(
    (nextMode: typeof thinkingMode) => {
      if (model.value.startsWith('chatgpt/') || nextMode === thinkingMode)
        return;
      setThinkingMode(nextMode);
      if (status === 'submitted' || status === 'streaming') stop();
    },
    [model.value, setThinkingMode, status, stop, thinkingMode]
  );

  const handleCreditSourceChange = useCallback(
    (nextSource: typeof activeCreditSource) => {
      if (
        model.value.startsWith('chatgpt/') ||
        nextSource === activeCreditSource
      )
        return;
      if (nextSource === 'workspace' && workspaceCreditLocked) return;
      setCreditSource(nextSource);
      if (status === 'submitted' || status === 'streaming') stop();
    },
    [
      model.value,
      activeCreditSource,
      setCreditSource,
      status,
      stop,
      workspaceCreditLocked,
    ]
  );

  const handleCreditSourceToggle = useCallback(() => {
    if (workspaceCreditLocked) return;
    handleCreditSourceChange(
      activeCreditSource === 'personal' ? 'workspace' : 'personal'
    );
  }, [activeCreditSource, handleCreditSourceChange, workspaceCreditLocked]);

  const { createChat, handleExportChat, resetConversationState } =
    useMiraChatActions({
      chat,
      chatId,
      clearAttachedFiles,
      cleanupPendingUploads,
      fallbackChatId,
      gatewayModelId,
      messageAttachments,
      messages,
      model,
      onRequestDenied: setRequestDenial,
      onRestorePrompt: restorePrompt,
      sendMessageWithCurrentConfig,
      setChat,
      setFallbackChatId,
      setInput,
      setMessageAttachments,
      setPendingPrompt,
      setStoredChatId,
      setWorkspaceContextId,
      stableChatId: chat?.id ?? stableChatId,
      status,
      t,
      thinkingMode,
      wsId,
    });

  const { handleSubmit, queuedText, dispatchPending, resetQueue } =
    useMiraMessageQueue({
      attachedFiles,
      disabled: model.disabled,
      onSubmitTiming: timing.begin,
      workspaceId: wsId,
      chatId: chat?.id,
      clearAttachedFiles,
      createChat,
      sendMessageWithCurrentConfig,
      snapshotAttachmentsForMessage,
      status,
      stop,
    });
  const handlePromptSubmit = useCallback(
    (value: string) => {
      setRequestDenial(null);
      setStreamFailed(false);
      handleSubmit(value);
    },
    [handleSubmit]
  );
  submitTextRef.current = handlePromptSubmit;

  const pendingDisplay =
    queuedText ??
    (dispatchPending?.parts[0]?.type === 'text'
      ? dispatchPending.parts[0].text
      : pendingPrompt);
  const hasFileOnlyPending =
    !pendingDisplay && messageAttachments.size > 0 && messages.length === 0;
  const hasMessages =
    messages.length > 0 || !!pendingDisplay || hasFileOnlyPending;
  const isStreaming = status === 'streaming';
  const isBusy = status === 'submitted' || isStreaming;

  useMiraChatEffects({
    chatId: stableChatId,
    isFullscreen,
    messageAttachmentsRef,
    messages,
    onToggleFullscreen,
    queryClient,
    routerRefresh: router.refresh,
    setMessageAttachments,
    setWorkspaceContextId,
    status,
    taskBoardId,
    wsId,
  });

  useEffect(() => {
    if (!hasMessages) {
      setViewOnly(false);
    }
  }, [hasMessages]);

  const handleNewConversation = useCallback(() => {
    if (status === 'submitted' || status === 'streaming') {
      stop();
    }
    setRequestDenial(null);
    setStreamFailed(false);
    lastSubmittedPromptRef.current = null;
    resetQueue();
    timing.cancel();
    void resetConversationState();
    setCreditSource('personal');
    onResetPanelState?.();
  }, [
    onResetPanelState,
    resetConversationState,
    resetQueue,
    setCreditSource,
    status,
    stop,
    timing,
  ]);

  const { hotkeyLabels, modelPickerHotkeySignal } = useMiraChatHotkeys({
    hasMessages,
    onCreditSourceToggle:
      workspaceCreditLocked || model.value.startsWith('chatgpt/')
        ? undefined
        : handleCreditSourceToggle,
    onExportChat: handleExportChat,
    onNewConversation: handleNewConversation,
    onThinkingModeChange: handleThinkingModeChange,
    onToggleFullscreen,
    onToggleViewOnly: () => setViewOnly((value) => !value),
  });

  const dataWorkspaceId =
    chatRequestBody.workspaceContextId === 'personal'
      ? (personalWorkspaceId ?? 'personal')
      : chatRequestBody.workspaceContextId;

  return (
    <div
      ref={panelRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onFocusCapture={() => {
        if (document.activeElement === inputRef.current) warmTempAuth();
      }}
      onInputCapture={(event) => {
        if (event.target === inputRef.current) warmTempAuth();
      }}
    >
      <MiraVoiceModeSwitcher
        key={stableChatId}
        initialLiveMode={thinkingMode === 'thinking' ? 'pro' : 'flash'}
        historyReady={!isRestoring}
        history={messages}
        onConversationChange={onLiveConversationChange}
        onBeforeVoiceStart={stop}
        composerRef={composerRef}
        creditSource={activeCreditSource}
        creditWsId={creditWsId}
        header={(modeControl) => (
          <MiraChatHeader
            hasMessages={hasMessages}
            hotkeyLabels={hotkeyLabels}
            isFullscreen={isFullscreen}
            modeControl={modeControl}
            onExportChat={handleExportChat}
            onNewConversation={handleNewConversation}
            onToggleFullscreen={onToggleFullscreen}
            onToggleViewOnly={() => setViewOnly((value) => !value)}
            t={t}
            viewOnly={viewOnly}
            workspaceContextBadge={workspaceContextBadge}
          />
        )}
        inputRef={inputRef}
        wsId={dataWorkspaceId}
      >
        {(onVoiceToggle, voiceActive, live) => (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {hasMessages ? (
              <MiraChatConversation
                liveResults={live.results}
                actionHandlers={actionHandlers}
                assistantName={assistantName}
                generativeUIStore={generativeUIStore}
                hasFileOnlyPending={hasFileOnlyPending}
                isBusy={isBusy}
                messageAttachments={messageAttachments}
                messages={messages}
                onAutoSubmitMermaidFix={handlePromptSubmit}
                pendingDisplay={pendingDisplay}
                pendingPrompt={pendingPrompt}
                queuedText={queuedText}
                dispatchPending={dispatchPending}
                onActivityVisible={timing.activityVisible}
                scrollContainerRef={scrollContainerRef}
                userAvatarUrl={userAvatarUrl}
                userName={userName}
              />
            ) : (
              <MiraChatEmptyState
                assistantName={assistantName}
                greetingKey={greetingKey}
                greetingT={greetingT}
                onOpenChat={
                  // The remounted panel restores the stored chat on mount.
                  onResetPanelState &&
                  ((id) => {
                    localStorage.setItem(`${STORAGE_KEY_PREFIX}${wsId}`, id);
                    onResetPanelState();
                  })
                }
                onQuickAction={handlePromptSubmit}
                t={t}
                userName={userName}
              />
            )}

            <MiraChatBottomBar
              denialBanner={
                requestDenial ? (
                  <MiraChatDenialBanner
                    billingWsId={creditWsId ?? personalWorkspaceId ?? wsId}
                    denial={requestDenial}
                    onDismiss={() => setRequestDenial(null)}
                  />
                ) : streamFailed && !isBusy ? (
                  <MiraChatStreamError
                    subscription={model.value.startsWith('chatgpt/')}
                    onDismiss={() => setStreamFailed(false)}
                    onRetry={model.disabled ? undefined : retryLastTurn}
                  />
                ) : null
              }
              liveControls={live.content}
              liveInputOpen={live.inputOpen}
              liveEntry={live.entry}
              composerRef={composerRef}
              assistantName={assistantName}
              attachedFiles={attachedFiles}
              bottomBarVisible={!viewOnly}
              canUploadFiles={supportsFileInput && !voiceActive}
              input={input}
              inputRef={inputRef}
              isBusy={isBusy}
              disabled={
                model.disabled ||
                (voiceActive && (!live.composer || live.composer.connecting))
              }
              onFileRemove={handleFileRemove}
              onFilesSelected={
                supportsFileInput && !voiceActive
                  ? handleFilesSelected
                  : undefined
              }
              onSubmit={
                voiceActive && live.composer?.connected
                  ? (text) => {
                      if (live.composer?.connected) {
                        live.composer.sendText(text);
                        setInput('');
                      }
                    }
                  : handlePromptSubmit
              }
              onVoiceToggle={onVoiceToggle}
              voiceActive={voiceActive}
              setInput={setInput}
              // Toolbar props
              activeCreditSource={activeCreditSource}
              creditWsId={creditWsId}
              hotkeyLabels={hotkeyLabels}
              isPersonalWorkspace={isPersonalDashboardWorkspace}
              model={model}
              modelPickerHotkeySignal={modelPickerHotkeySignal}
              onCreditSourceChange={handleCreditSourceChange}
              onModelChange={handleModelChange}
              onThinkingModeChange={handleThinkingModeChange}
              personalWsId={personalWorkspaceId ?? undefined}
              thinkingMode={thinkingMode}
              toolbarContentRef={toolbarContentRef}
              workspaceCreditLocked={workspaceCreditLocked}
              wsId={wsId}
            />
          </div>
        )}
      </MiraVoiceModeSwitcher>
    </div>
  );
}
