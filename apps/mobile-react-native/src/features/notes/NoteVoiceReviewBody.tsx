import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  SkeletonRows,
  Text,
  TextArea,
  TextField,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { NoteVoiceControlsBar } from './NoteVoiceControlsBar';
import { NoteVoiceReviewSections } from './NoteVoiceReviewSections';
import type { NoteVoiceCaptureState, NoteVoiceJob } from './partsTypes';

export interface NoteVoiceReviewBodyProps {
  /** Required account and workspace scope. */
  scopeKey: string;
  noteId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  status: ScreenStatus;
  isNoPermission: boolean;
  canUseVoiceNotes: boolean;
  canSaveNote: boolean;
  scopedJob: NoteVoiceJob | null;
  capture: NoteVoiceCaptureState;
  canResubmit: boolean;
  unavailable: boolean;
  offline: boolean;
  anyLocked: boolean;
  isProcessing: boolean;
  isReviewRequired: boolean;
  isRetryableFailure: boolean;
  isSilentCompleted: boolean;
  isReviewableJob: boolean;
  hasActiveCapture: boolean;
  hasTextToProtect: boolean;
  existingNoteBody: string;
  draftTitle: string;
  draftText: string;
  errorMessage: string | null;
  locale?: Locale;
  onChangeTitle: (next: string) => void;
  onChangeText: (next: string) => void;
  onStartRecording?: () => void | Promise<void>;
  onPauseRecording?: () => void | Promise<void>;
  onResumeRecording?: () => void | Promise<void>;
  onRetakeRecording?: () => void | Promise<void>;
  onCancelRecording?: () => void | Promise<void>;
  onPlayAudio?: () => void | Promise<void>;
  onPauseAudio?: () => void | Promise<void>;
  onSendAudio?: () => void | Promise<void>;
  onRetrySend?: () => void;
  onRetry?: () => void;
  onRequestDelete?: () => void;
  onActionError?: (error: unknown) => void;
}

export function NoteVoiceReviewBody({
  scopeKey,
  noteId = null,
  locked,
  status,
  isNoPermission,
  canUseVoiceNotes,
  canSaveNote,
  scopedJob,
  capture,
  canResubmit,
  unavailable,
  offline,
  anyLocked,
  isProcessing,
  isReviewRequired,
  isRetryableFailure,
  isSilentCompleted,
  isReviewableJob,
  hasActiveCapture,
  hasTextToProtect,
  existingNoteBody,
  draftTitle,
  draftText,
  errorMessage,
  locale = 'en',
  onChangeTitle,
  onChangeText,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onRetakeRecording,
  onCancelRecording,
  onPlayAudio,
  onPauseAudio,
  onSendAudio,
  onRetrySend,
  onRetry,
  onRequestDelete,
  onActionError,
}: NoteVoiceReviewBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  if (isNoPermission) {
    return (
      <EmptyState
        testID="note-voice-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.screenNoPermissionTitle}
        description={m.screenNoPermissionDescription}
      />
    );
  }

  if (status === 'loading' && !scopedJob && !hasTextToProtect) {
    return (
      <SkeletonRows
        testID="note-voice-loading"
        count={4}
        loadingLabel={m.commonLoading}
      />
    );
  }

  if (status === 'error' && !scopedJob && !hasTextToProtect) {
    return offline ? (
      <EmptyState
        testID="note-voice-offline-empty"
        icon="cloud-offline-outline"
        tone="orange"
        title={m.screenOfflineTitle}
        description={m.screenOfflineDescription}
        actionLabel={onRetry ? m.commonRetry : undefined}
        onAction={onRetry}
      />
    ) : (
      <ErrorState
        testID="note-voice-error"
        title={m.notesVoiceUnavailable}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }

  const showEditor =
    !isSilentCompleted &&
    !isReviewRequired &&
    !isProcessing &&
    !(status === 'empty' && !scopedJob && !hasTextToProtect);

  return (
    <View style={{ gap: theme.space['3'] }}>
      {offline ? (
        <Banner
          testID="note-voice-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {errorMessage ? (
        <Banner
          testID="note-voice-save-error"
          tone="error"
          title={errorMessage}
        />
      ) : null}

      {unavailable ? (
        <Banner
          testID="note-voice-unavailable-banner"
          tone="warning"
          title={m.notesVoiceUnavailable}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {isProcessing ? (
        <Banner
          testID="note-voice-processing-banner"
          tone="info"
          title={m.notesVoiceProcessing}
        />
      ) : null}

      {isReviewRequired ? (
        <Banner
          testID="note-voice-review-required-banner"
          tone="warning"
          title={m.notesVoiceReviewRequired}
        />
      ) : null}

      {isRetryableFailure ? (
        <Banner
          testID="note-voice-failed-banner"
          tone="error"
          title={m.notesVoiceFailed}
          actionLabel={
            canResubmit && onRetrySend && !offline ? m.commonRetry : undefined
          }
          onAction={canResubmit && !offline ? onRetrySend : undefined}
        />
      ) : null}

      <NoteVoiceControlsBar
        scopeKey={scopeKey}
        noteId={noteId}
        locked={locked}
        capture={capture}
        hasExistingJob={scopedJob !== null}
        canUseVoice={canUseVoiceNotes}
        canSendAudio={canResubmit}
        busy={anyLocked || isProcessing}
        offline={offline}
        locale={locale}
        onStartRecording={onStartRecording}
        onPauseRecording={onPauseRecording}
        onResumeRecording={onResumeRecording}
        onRetakeRecording={onRetakeRecording}
        onCancelRecording={onCancelRecording}
        onPlayAudio={onPlayAudio}
        onPauseAudio={onPauseAudio}
        onSendAudio={onSendAudio}
        onActionError={onActionError}
      />

      {status === 'empty' &&
      !scopedJob &&
      !hasTextToProtect &&
      !hasActiveCapture ? (
        <EmptyState
          testID="note-voice-empty"
          icon="mic-outline"
          tone="blue"
          title={m.notesVoiceNoSpeech}
        />
      ) : null}

      {isSilentCompleted ? (
        <Banner
          testID="note-voice-no-speech"
          tone="warning"
          title={m.notesVoiceNoSpeech}
        />
      ) : null}

      {isReviewableJob && scopedJob ? (
        <>
          <Text variant="body-sm" tone="muted">
            {m.notesVoiceProposalNotice}
          </Text>
          <NoteVoiceReviewSections
            locked={locked}
            job={scopedJob}
            locale={locale}
          />
        </>
      ) : null}

      {showEditor ? (
        <View style={{ gap: theme.space['3'] }}>
          <TextField
            testID="note-voice-title-input"
            label={m.notesTitlePlaceholder}
            placeholder={m.notesTitlePlaceholder}
            value={draftTitle}
            editable={!anyLocked && canSaveNote}
            onChangeText={onChangeTitle}
          />

          <TextArea
            testID="note-voice-text-input"
            label={m.notesVoiceTextPreviewLabel}
            placeholder={m.notesStartWriting}
            helperText={
              existingNoteBody.trim().length > 0
                ? m.notesVoiceAppendNotice
                : undefined
            }
            value={draftText}
            editable={!anyLocked && canSaveNote}
            minHeight={140}
            onChangeText={onChangeText}
          />
        </View>
      ) : null}

      {scopedJob && !isProcessing && onRequestDelete ? (
        <Button
          testID="note-voice-delete-result"
          label={m.notesVoiceDelete}
          icon="trash-outline"
          variant="destructive"
          disabled={anyLocked}
          onPress={onRequestDelete}
          fullWidth
        />
      ) : null}
    </View>
  );
}
