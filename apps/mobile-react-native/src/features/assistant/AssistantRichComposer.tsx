import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  IconButton,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { AssistantAttachmentStrip } from './AssistantAttachmentStrip';
import { AssistantInlineVoiceBar } from './AssistantInlineVoiceBar';
import type {
  AssistantChatAttachment,
  AssistantOpenLinkHandler,
  AssistantRichMessage,
  AssistantVoiceCaptureViewState,
} from './chatTypes';

export interface AssistantRichComposerProps {
  /** Required account + workspace key passed to stateful attachment/voice children. */
  scopeKey: string;
  conversationId?: string | null;
  locale?: Locale;
  isLocalMode: boolean;
  offline: boolean;
  isStreaming: boolean;
  sending: boolean;
  sendDisabled: boolean;
  canAttach: boolean;
  canVoice: boolean;
  askPlaceholder: string;
  draftText: string;
  replyTarget: AssistantRichMessage | null;
  attachments: readonly AssistantChatAttachment[];
  voiceState: AssistantVoiceCaptureViewState;
  onChangeDraft: (text: string) => void;
  onCancelReply: () => void;
  onOpenAttachmentSheet?: () => void;
  onRemoveAttachment?: (attachmentId: string) => void | Promise<void>;
  onRetryAttachment?: (attachmentId: string) => void | Promise<void>;
  onOpenDocument?: AssistantOpenLinkHandler;
  onStartVoice?: () => void | Promise<void>;
  onCancelVoice?: () => void | Promise<void>;
  onPauseVoice?: () => void | Promise<void>;
  onResumeVoice?: () => void | Promise<void>;
  onRestartVoice?: () => void | Promise<void>;
  onAttachVoice?: () => void | Promise<void>;
  onSendVoice?: () => void | Promise<void>;
  onSend: () => void;
  onStopStreaming?: () => void;
}

/**
 * Matches Flutter `AssistantComposerDock` (`assistant_composer_dock.dart`):
 * - Reply preview banner above composer (hidden in local mode)
 * - Horizontal composer attachment strip with progress, retry, and remove (hidden in local mode)
 * - Inline voice capture bar when recording/paused (hidden in local mode)
 * - Attachment trigger, text prompt, microphone trigger (when empty & remote), and Send/Stop button
 */
export function AssistantRichComposer({
  scopeKey,
  conversationId = null,
  locale = 'en',
  isLocalMode,
  offline,
  isStreaming,
  sending,
  sendDisabled,
  canAttach,
  canVoice,
  askPlaceholder,
  draftText,
  replyTarget,
  attachments,
  voiceState,
  onChangeDraft,
  onCancelReply,
  onOpenAttachmentSheet,
  onRemoveAttachment,
  onRetryAttachment,
  onOpenDocument,
  onStartVoice,
  onCancelVoice,
  onPauseVoice,
  onResumeVoice,
  onRestartVoice,
  onAttachVoice,
  onSendVoice,
  onSend,
  onStopStreaming,
}: AssistantRichComposerProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const voiceStartLock = useSubmitLock();
  const voiceEpochRef = useRef(0);

  useEffect(() => {
    voiceEpochRef.current += 1;
  }, [scopeKey, conversationId]);

  const voiceActive = !isLocalMode && voiceState.status !== 'idle';
  const hasPrompt = draftText.trim().length > 0 || attachments.length > 0;
  const showMic =
    !isLocalMode &&
    !voiceActive &&
    !hasPrompt &&
    !isStreaming &&
    canVoice &&
    Boolean(onStartVoice);

  return (
    <View
      testID="assistant-rich-composer"
      style={[
        styles.composer,
        {
          borderTopColor: theme.colors.border,
          backgroundColor: theme.colors.background,
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      {replyTarget && !isLocalMode ? (
        <Banner
          testID="assistant-reply-banner"
          title={replyTarget.content || m.assistantReplyMessageAction}
          tone="info"
          actionLabel={m.assistantCancelAction}
          onAction={onCancelReply}
        />
      ) : null}

      {!isLocalMode && attachments.length > 0 ? (
        <AssistantAttachmentStrip
          scopeKey={scopeKey}
          conversationId={conversationId}
          attachments={attachments}
          locale={locale}
          horizontal
          offline={offline}
          onRemove={onRemoveAttachment}
          onRetry={onRetryAttachment}
          onOpenDocument={onOpenDocument}
          testID="assistant-composer-attachments"
        />
      ) : null}

      {!isLocalMode && (voiceActive || voiceState.error) ? (
        <AssistantInlineVoiceBar
          scopeKey={scopeKey}
          conversationId={conversationId}
          state={voiceState}
          locale={locale}
          offline={offline}
          onCancel={onCancelVoice ?? (() => undefined)}
          onPause={onPauseVoice ?? (() => undefined)}
          onResume={onResumeVoice ?? (() => undefined)}
          onRestart={onRestartVoice ?? (() => undefined)}
          onAttach={onAttachVoice ?? (() => undefined)}
          onSendNow={onSendVoice ?? (() => undefined)}
        />
      ) : null}

      {!voiceActive ? (
        <View style={[styles.inputRow, { gap: theme.space['1.5'] }]}>
          {!isLocalMode && canAttach && onOpenAttachmentSheet ? (
            <IconButton
              testID="assistant-open-attachments"
              icon="attach-outline"
              variant="surface"
              disabled={sending || offline}
              accessibilityLabel={m.assistantAttachFilesAction}
              onPress={onOpenAttachmentSheet}
            />
          ) : null}

          <View style={styles.flex}>
            <TextField
              testID="assistant-composer-input"
              placeholder={askPlaceholder}
              accessibilityLabel={m.assistantInputLabel}
              value={draftText}
              onChangeText={onChangeDraft}
            />
          </View>

          {showMic ? (
            <IconButton
              testID="assistant-composer-mic"
              icon="mic-outline"
              variant="surface"
              disabled={
                sending || offline || sendDisabled || voiceStartLock.isLocked
              }
              accessibilityLabel={m.voiceRecord}
              onPress={() => {
                if (!onStartVoice) return;
                const captured = voiceEpochRef.current;
                voiceStartLock.run(async () => {
                  if (voiceEpochRef.current !== captured) return;
                  await onStartVoice();
                });
              }}
            />
          ) : isStreaming && onStopStreaming ? (
            <Button
              testID="assistant-stop-button"
              label={m.assistantLocalStop}
              size="sm"
              variant="destructive"
              onPress={onStopStreaming}
            />
          ) : (
            <Button
              testID="assistant-send-button"
              label={m.assistantSendAction}
              size="sm"
              variant="primary"
              loading={sending}
              disabled={sending || sendDisabled || !hasPrompt}
              onPress={onSend}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
});
