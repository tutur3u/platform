import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  Dialog,
  Sheet,
  useSubmitLock,
  type ScreenStatus,
} from '../../ui';
import { NoteVoiceReviewBody } from './NoteVoiceReviewBody';
import {
  appendVoiceTextPreservingTyped,
  buildNotePartScopeId,
  buildVoiceNotePlainText,
  buildVoiceNoteTipTapDocFromText,
  canReviewVoiceJob,
  canSaveVoiceJob,
  isMatchingVoiceJobWorkspace,
  isVoiceJobProcessing,
  isVoiceJobRetryable,
  type NoteVoiceCaptureState,
  type NoteVoiceJob,
  type NoteVoiceSaveRequest,
} from './partsTypes';

export interface NoteVoiceReviewSheetProps {
  visible: boolean;
  /** Required account and workspace scope; resets all local drafts and dialogs on change. */
  scopeKey: string;
  /** Optional current note id; resets all local drafts and dialogs on change. */
  noteId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  status: ScreenStatus;
  /** Workspace id used to reject mismatched voice jobs. */
  workspaceId?: string | null;
  /** Existing typed body in the note; preserved and never replaced automatically. */
  existingNoteBody?: string;
  canUseVoiceNotes?: boolean;
  canSaveNote?: boolean;
  job?: NoteVoiceJob | null;
  capture?: NoteVoiceCaptureState;
  canResubmit?: boolean;
  unavailable?: boolean;
  saving?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Explicit audio callbacks; nothing starts recording automatically. */
  onStartRecording?: () => void | Promise<void>;
  onPauseRecording?: () => void | Promise<void>;
  onResumeRecording?: () => void | Promise<void>;
  onRetakeRecording?: () => void | Promise<void>;
  onCancelRecording?: () => void | Promise<void>;
  onPlayAudio?: () => void | Promise<void>;
  onPauseAudio?: () => void | Promise<void>;
  onSendAudio?: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  onDiscardResult?: () => void | Promise<void>;
  onSave: (request: NoteVoiceSaveRequest) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

const DEFAULT_CAPTURE: NoteVoiceCaptureState = {
  status: 'idle',
  seconds: 0,
  levels: [],
  error: null,
};

export function NoteVoiceReviewSheet(props: NoteVoiceReviewSheetProps) {
  if (props.locked) {
    return null;
  }

  return (
    <NoteVoiceReviewSheetBody
      key={buildNotePartScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteVoiceReviewSheetBody({
  visible,
  scopeKey,
  noteId = null,
  locked,
  status,
  workspaceId = null,
  existingNoteBody = '',
  canUseVoiceNotes = false,
  canSaveNote = false,
  job = null,
  capture = DEFAULT_CAPTURE,
  canResubmit = false,
  unavailable = false,
  saving = false,
  offline = false,
  errorBanner = null,
  locale = 'en',
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onRetakeRecording,
  onCancelRecording,
  onPlayAudio,
  onPauseAudio,
  onSendAudio,
  onRefresh,
  onDiscardResult,
  onSave,
  onSaveError,
  onActionError,
  onRetry,
  onClose,
}: NoteVoiceReviewSheetProps) {
  const m = getMessages(locale);
  const isNoPermission = !canUseVoiceNotes || status === 'no-permission';

  const incomingScopedJob = useMemo<NoteVoiceJob | null>(() => {
    if (isNoPermission || !job) return null;
    if (!isMatchingVoiceJobWorkspace(job, workspaceId)) return null;
    return job;
  }, [isNoPermission, job, workspaceId]);

  const [activeJob, setActiveJob] = useState<NoteVoiceJob | null>(
    incomingScopedJob
  );

  const initialSourceTitle =
    incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
      ? (incomingScopedJob.artifact?.title?.trim() ?? '')
      : '';
  const initialSourceText =
    incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
      ? buildVoiceNotePlainText(incomingScopedJob)
      : '';

  const [draftTitle, setDraftTitle] = useState(initialSourceTitle);
  const [draftText, setDraftText] = useState(initialSourceText);
  const [touchedTitle, setTouchedTitle] = useState(false);
  const [touchedText, setTouchedText] = useState(false);
  const [savedClean, setSavedClean] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const lastHydratedSourceRef = useRef<{
    jobId: string | null;
    title: string;
    text: string;
  }>({
    jobId: incomingScopedJob?.id ?? null,
    title: initialSourceTitle,
    text: initialSourceText,
  });
  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  const activeIdentityRef = useRef(buildNotePartScopeId(scopeKey, noteId));

  visibleRef.current = visible;
  activeIdentityRef.current = buildNotePartScopeId(scopeKey, noteId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible || isNoPermission) {
      setConfirmCloseOpen(false);
      setConfirmDeleteOpen(false);
      setSaveError(null);
      if (!visible || isNoPermission) {
        setActiveJob(null);
        lastHydratedSourceRef.current = { jobId: null, title: '', text: '' };
        setDraftTitle('');
        setDraftText('');
        setTouchedTitle(false);
        setTouchedText(false);
        setSavedClean(false);
      }
    }
  }, [isNoPermission, visible]);

  // Keep an edited recording pinned until saved or discarded; start another recording with its own text once clean.
  useEffect(() => {
    if (isNoPermission || !visible) return;

    if (activeJob && !isMatchingVoiceJobWorkspace(activeJob, workspaceId)) {
      const nextTitle =
        incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
          ? (incomingScopedJob.artifact?.title?.trim() ?? '')
          : '';
      const nextText =
        incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
          ? buildVoiceNotePlainText(incomingScopedJob)
          : '';
      setActiveJob(incomingScopedJob);
      lastHydratedSourceRef.current = {
        jobId: incomingScopedJob?.id ?? null,
        title: nextTitle,
        text: nextText,
      };
      setDraftTitle(nextTitle);
      setDraftText(nextText);
      setTouchedTitle(false);
      setTouchedText(false);
      setSavedClean(false);
      setSaveError(null);
      setConfirmCloseOpen(false);
      setConfirmDeleteOpen(false);
      return;
    }

    const nextJobId = incomingScopedJob?.id ?? null;
    const currentJobId = activeJob?.id ?? null;
    const hasTypedEdits = touchedTitle || touchedText;

    if (nextJobId !== currentJobId) {
      if (hasTypedEdits) {
        return;
      }
      const nextTitle =
        incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
          ? (incomingScopedJob.artifact?.title?.trim() ?? '')
          : '';
      const nextText =
        incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
          ? buildVoiceNotePlainText(incomingScopedJob)
          : '';
      setActiveJob(incomingScopedJob);
      lastHydratedSourceRef.current = {
        jobId: nextJobId,
        title: nextTitle,
        text: nextText,
      };
      setDraftTitle(nextTitle);
      setDraftText(nextText);
      setSavedClean(false);
      setSaveError(null);
      setConfirmCloseOpen(false);
      setConfirmDeleteOpen(false);
      return;
    }

    if (incomingScopedJob !== activeJob) {
      setActiveJob(incomingScopedJob);
    }

    const nextSourceTitle =
      incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
        ? (incomingScopedJob.artifact?.title?.trim() ?? '')
        : '';
    const nextSourceText =
      incomingScopedJob && canSaveVoiceJob(incomingScopedJob)
        ? buildVoiceNotePlainText(incomingScopedJob)
        : '';

    const prevSource = lastHydratedSourceRef.current;
    if (!touchedTitle && nextSourceTitle !== prevSource.title) {
      setDraftTitle(nextSourceTitle);
      setSavedClean(false);
    }
    if (!touchedText && nextSourceText !== prevSource.text) {
      setDraftText(nextSourceText);
      setSavedClean(false);
    }
    lastHydratedSourceRef.current = {
      jobId: nextJobId,
      title: nextSourceTitle,
      text: nextSourceText,
    };
  }, [
    activeJob,
    incomingScopedJob,
    isNoPermission,
    touchedText,
    touchedTitle,
    visible,
    workspaceId,
  ]);

  const scopedJob = useMemo<NoteVoiceJob | null>(() => {
    if (isNoPermission || !activeJob) return null;
    if (!isMatchingVoiceJobWorkspace(activeJob, workspaceId)) return null;
    return activeJob;
  }, [activeJob, isNoPermission, workspaceId]);

  const saveLock = useSubmitLock({ locked: saving, onError: onSaveError });
  const deleteLock = useSubmitLock({ onError: onActionError ?? onSaveError });
  const refreshLock = useSubmitLock({ onError: onActionError });
  const retrySendLock = useSubmitLock({ onError: onActionError });

  const anyLocked =
    saveLock.isLocked || deleteLock.isLocked || retrySendLock.isLocked;
  const isProcessing = isVoiceJobProcessing(scopedJob);
  const isReviewRequired = scopedJob?.status === 'review_required';
  const isRetryableFailure = isVoiceJobRetryable(scopedJob);
  const isSilentCompleted =
    scopedJob?.status === 'completed' && !canSaveVoiceJob(scopedJob);
  const isReviewableJob = canReviewVoiceJob(scopedJob);
  const hasActiveCapture =
    capture.status === 'recording' || capture.status === 'paused';

  const hasTextToProtect =
    draftText.trim().length > 0 || draftTitle.trim().length > 0;
  const hasUnsavedContent =
    (!savedClean && hasTextToProtect) || hasActiveCapture;

  const canSaveDraft =
    !isNoPermission &&
    canSaveNote &&
    !offline &&
    !anyLocked &&
    !isProcessing &&
    !isReviewRequired &&
    draftText.trim().length > 0 &&
    (scopedJob === null || canSaveVoiceJob(scopedJob));

  const handleRequestClose = () => {
    if (anyLocked) return;
    if (!isNoPermission && hasUnsavedContent) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (!canSaveDraft || locked) return;
    const identity = activeIdentityRef.current;
    const resolvedTitle = draftTitle.trim() || m.notesUntitled;
    const request: NoteVoiceSaveRequest = {
      ...(scopedJob ? { jobId: scopedJob.id } : {}),
      title: resolvedTitle,
      reviewedText: draftText,
      combinedBody: appendVoiceTextPreservingTyped(existingNoteBody, draftText),
      notePayload: {
        ...(scopedJob ? { id: scopedJob.id } : {}),
        title: resolvedTitle,
        content: buildVoiceNoteTipTapDocFromText(draftText),
      },
    };

    setSaveError(null);
    saveLock.run(async () => {
      try {
        await onSave(request);
      } catch (error: unknown) {
        if (
          mountedRef.current &&
          visibleRef.current &&
          activeIdentityRef.current === identity
        ) {
          setSaveError(m.notesSaveError);
        }
        throw error;
      }
      if (
        mountedRef.current &&
        visibleRef.current &&
        activeIdentityRef.current === identity
      ) {
        setTouchedTitle(false);
        setTouchedText(false);
        setSavedClean(true);
      }
    });
  };

  const handleConfirmDelete = () => {
    if (!onDiscardResult || isNoPermission || isProcessing) return;
    const identity = activeIdentityRef.current;
    deleteLock.run(async () => {
      try {
        await onDiscardResult();
      } catch (error: unknown) {
        if (
          mountedRef.current &&
          visibleRef.current &&
          activeIdentityRef.current === identity
        ) {
          setConfirmDeleteOpen(false);
          setSaveError(m.notesDeleteError);
        }
        throw error;
      }
      if (
        mountedRef.current &&
        visibleRef.current &&
        activeIdentityRef.current === identity
      ) {
        setConfirmDeleteOpen(false);
        setDraftTitle('');
        setDraftText('');
        setTouchedTitle(false);
        setTouchedText(false);
        setSavedClean(false);
        setSaveError(null);
      }
    });
  };

  const deleteDescription = draftTitle.trim()
    ? formatMessage(
        m.notesVoiceDeleteNamedDescription,
        { title: draftTitle.trim() },
        locale
      )
    : m.notesVoiceProposalNotice;

  const retryHandler = onRefresh
    ? () => refreshLock.run(() => onRefresh())
    : onRetry;
  const retrySendHandler = onSendAudio
    ? () => retrySendLock.run(() => onSendAudio())
    : undefined;

  const hideFooter =
    isNoPermission ||
    (status === 'loading' && !scopedJob && !hasTextToProtect) ||
    (status === 'error' && !scopedJob && !hasTextToProtect);

  return (
    <>
      <Sheet
        testID="note-voice-review-sheet"
        visible={visible}
        onClose={handleRequestClose}
        title={isNoPermission ? m.notesTitle : m.notesVoiceReview}
        closeLabel={m.commonClose}
        dismissDisabled={anyLocked}
        footer={
          hideFooter ? undefined : (
            <View style={styles.footer}>
              <Button
                testID="note-voice-save-button"
                label={m.notesVoiceSave}
                icon="save-outline"
                loading={saveLock.isLocked}
                disabled={!canSaveDraft}
                onPress={handleSave}
                fullWidth
              />
            </View>
          )
        }
      >
        <NoteVoiceReviewBody
          scopeKey={scopeKey}
          noteId={noteId}
          locked={locked}
          status={status}
          isNoPermission={isNoPermission}
          canUseVoiceNotes={canUseVoiceNotes}
          canSaveNote={canSaveNote}
          scopedJob={scopedJob}
          capture={capture}
          canResubmit={canResubmit}
          unavailable={unavailable}
          offline={offline}
          anyLocked={anyLocked}
          isProcessing={isProcessing}
          isReviewRequired={isReviewRequired}
          isRetryableFailure={isRetryableFailure}
          isSilentCompleted={isSilentCompleted}
          isReviewableJob={isReviewableJob}
          hasActiveCapture={hasActiveCapture}
          hasTextToProtect={hasTextToProtect}
          existingNoteBody={existingNoteBody}
          draftTitle={draftTitle}
          draftText={draftText}
          errorMessage={saveError ?? errorBanner}
          locale={locale}
          onChangeTitle={(next) => {
            setTouchedTitle(true);
            setSavedClean(false);
            setDraftTitle(next);
          }}
          onChangeText={(next) => {
            setTouchedText(true);
            setSavedClean(false);
            setDraftText(next);
          }}
          onStartRecording={onStartRecording}
          onPauseRecording={onPauseRecording}
          onResumeRecording={onResumeRecording}
          onRetakeRecording={onRetakeRecording}
          onCancelRecording={onCancelRecording}
          onPlayAudio={onPlayAudio}
          onPauseAudio={onPauseAudio}
          onSendAudio={onSendAudio}
          onRetrySend={retrySendHandler}
          onRetry={retryHandler}
          onRequestDelete={
            onDiscardResult ? () => setConfirmDeleteOpen(true) : undefined
          }
          onActionError={onActionError}
        />
      </Sheet>

      <Dialog
        testID="note-voice-discard-dialog"
        visible={confirmCloseOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmCloseOpen(false)}
        onConfirm={() => {
          setConfirmCloseOpen(false);
          onClose();
        }}
      />

      <Dialog
        testID="note-voice-delete-dialog"
        visible={confirmDeleteOpen}
        title={m.notesVoiceDelete}
        description={deleteDescription}
        confirmLabel={m.notesVoiceDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}

const styles = StyleSheet.create({
  footer: {
    width: '100%',
  },
});
