'use client';

import type { AIModelUI } from '@tuturuuu/types';
import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { cn } from '@tuturuuu/utils/format';
import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode, RefObject } from 'react';
import type { LiveEntryState } from '@/hooks/use-live-eligibility';
import { LiveStartControl } from '../assistant/live-eligibility/live-start-control';
import ChatInputBar from './chat-input-bar';
import type { ChatFile } from './file-preview-chips';
import type { CreditSource, ThinkingMode } from './mira-chat-constants';
import MiraChatInputToolbar from './mira-chat-input-toolbar';
import { MiraComposerOptions } from './mira-composer-options';
import MiraModelSelector from './mira-model-selector';
import { MiraWorkspaceContextSelector } from './mira-workspace-context-selector';
import { useMiraKeyboardAvoidance } from './use-mira-keyboard-avoidance';

interface MiraChatBottomBarProps {
  denialBanner?: ReactNode;
  liveControls?: ReactNode;
  liveInputOpen?: boolean;
  liveEntry?: LiveEntryState;
  composerRef?: RefObject<HTMLDivElement | null>;
  assistantName: string;
  attachedFiles: ChatFile[];
  bottomBarVisible: boolean;
  canUploadFiles: boolean;
  input: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isBusy: boolean;
  disabled?: boolean;
  onFileRemove: (id: string) => void;
  onFilesSelected?: (files: File[]) => void;
  onSubmit: (value: string) => void;
  onVoiceToggle?: () => void;
  voiceActive?: boolean;
  setInput: (value: string) => void;
  // Toolbar props
  activeCreditSource: CreditSource;
  creditWsId?: string;
  isPersonalWorkspace: boolean;
  model: AIModelUI;
  modelPickerHotkeySignal: number;
  onCreditSourceChange: (source: CreditSource) => void;
  onModelChange: (model: AIModelUI) => void;
  onThinkingModeChange: (mode: ThinkingMode) => void;
  personalWsId?: string;
  thinkingMode: ThinkingMode;
  toolbarContentRef: RefObject<HTMLDivElement | null>;
  workspaceCreditLocked: boolean;
  wsId: string;
  hotkeyLabels: {
    creditSource: string;
    fastMode: string;
    modelPicker: string;
    thinkingMode: string;
  };
}

export function MiraChatBottomBar({
  denialBanner,
  liveControls,
  liveInputOpen,
  liveEntry,
  composerRef,
  assistantName,
  attachedFiles,
  bottomBarVisible,
  canUploadFiles,
  input,
  inputRef,
  isBusy,
  disabled,
  onFileRemove,
  onFilesSelected,
  onSubmit,
  onVoiceToggle,
  voiceActive,
  setInput,
  // Toolbar props
  activeCreditSource,
  creditWsId,
  isPersonalWorkspace,
  model,
  modelPickerHotkeySignal,
  onCreditSourceChange,
  onModelChange,
  onThinkingModeChange,
  personalWsId,
  thinkingMode,
  toolbarContentRef,
  workspaceCreditLocked,
  wsId,
  hotkeyLabels,
}: MiraChatBottomBarProps) {
  const reducedMotion = useReducedMotion();
  const toolbarShown = bottomBarVisible || !!input || attachedFiles.length > 0;
  const inputVisible = !voiceActive || !!liveInputOpen;
  useMiraKeyboardAvoidance(composerRef);
  // The desktop app has one message box: the model beside the send button and
  // everything else behind "+". Live keeps its own controls above the box.
  const oneBox = useInDesktopShell() && !voiceActive;
  const toolbar = (
    <MiraChatInputToolbar
      activeCreditSource={activeCreditSource}
      creditWsId={creditWsId}
      hotkeyLabels={hotkeyLabels}
      isPersonalWorkspace={isPersonalWorkspace}
      model={model}
      modelInBox={oneBox}
      modelPickerHotkeySignal={modelPickerHotkeySignal}
      onCreditSourceChange={onCreditSourceChange}
      onModelChange={onModelChange}
      onThinkingModeChange={onThinkingModeChange}
      personalWsId={personalWsId}
      thinkingMode={thinkingMode}
      workspaceCreditLocked={workspaceCreditLocked}
      wsId={wsId}
    />
  );
  return (
    <div
      ref={composerRef}
      data-mira-composer=""
      className="relative z-10 flex min-w-0 max-w-full shrink-0 scroll-mb-2 flex-col gap-2 px-0 pt-2 pb-0 sm:p-4"
    >
      {denialBanner}
      <div
        data-mira-toolset=""
        hidden={oneBox || (!voiceActive && !toolbarShown)}
        className={cn(
          'min-w-0 rounded-2xl border border-border/60 bg-muted/20 p-2 shadow-xs',
          // Phones reach the chat tools through the composer's "+" menu.
          !voiceActive && 'max-sm:hidden'
        )}
      >
        <motion.div
          key={voiceActive ? 'live' : 'chat'}
          initial={reducedMotion ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.18 }}
        >
          {voiceActive ? (
            liveControls
          ) : oneBox ? null : (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div ref={toolbarContentRef} className="min-w-0 flex-1">
                {toolbar}
              </div>
              {onVoiceToggle && (
                <LiveStartControl entry={liveEntry} onStart={onVoiceToggle} />
              )}
            </div>
          )}
        </motion.div>
      </div>
      <div
        aria-hidden={!inputVisible}
        inert={!inputVisible}
        className={cn(
          'grid min-w-0 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
          inputVisible
            ? 'grid-rows-[1fr] opacity-100 motion-safe:delay-75'
            : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="relative min-w-0 rounded-2xl">
            <ChatInputBar
              input={input}
              setInput={setInput}
              onSubmit={onSubmit}
              isStreaming={isBusy}
              disabled={disabled}
              assistantName={assistantName}
              onVoiceToggle={undefined}
              voiceActive={voiceActive}
              inputRef={inputRef}
              files={attachedFiles}
              onFilesSelected={onFilesSelected}
              onFileRemove={onFileRemove}
              canUploadFiles={canUploadFiles}
              leadingAtEveryWidth={oneBox}
              trailing={
                oneBox ? (
                  <MiraModelSelector
                    creditsWsId={creditWsId}
                    disabled={false}
                    hotkeySignal={modelPickerHotkeySignal}
                    model={model}
                    onChange={onModelChange}
                    shortcutLabel={hotkeyLabels.modelPicker}
                    showModelName
                    wsId={wsId}
                  />
                ) : undefined
              }
              leading={
                voiceActive
                  ? undefined
                  : (composer) => (
                      <MiraComposerOptions
                        composer={composer}
                        context={
                          oneBox ? (
                            <MiraWorkspaceContextSelector wsId={wsId} />
                          ) : undefined
                        }
                        toolbar={toolbar}
                        live={
                          onVoiceToggle
                            ? (close) => (
                                <LiveStartControl
                                  entry={liveEntry}
                                  variant="row"
                                  onStart={() => {
                                    close();
                                    onVoiceToggle();
                                  }}
                                />
                              )
                            : undefined
                        }
                      />
                    )
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
