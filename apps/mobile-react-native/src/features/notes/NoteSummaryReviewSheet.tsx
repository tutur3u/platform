import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Dialog, Sheet, useTheme, type ScreenStatus } from '../../ui';
import { NoteSummaryReviewBody } from './NoteSummaryReviewBody';
import {
  buildNoteSummaryScopeId,
  type NoteSummaryAppendRequest,
  type NoteSummaryAppendResult,
  type NoteSummaryGenerateRequest,
  type NoteSummaryInstalledModel,
  type NoteSummaryRunState,
  type NoteSummaryStopRequest,
  type NoteSummaryStreamSink,
} from './summaryTypes';
import { useNoteSummaryController } from './useNoteSummaryController';

export interface NoteSummaryReviewSheetProps {
  visible: boolean;
  /** Required account and workspace scope; resets state and ignores late output on change. */
  scopeKey: string;
  /** Current note id; resets state and ignores late output on change. */
  noteId: string | null;
  /** Required locked-note fence: when true, renders nothing, starts nothing, offers no action. */
  locked: boolean;
  /** Plain text of the current note; never displayed, logged, or put in errors/labels. */
  noteText: string;
  /** Optional revision token of the current note for drift detection during generation. */
  noteRevision?: number | string | null;
  /** Archived notes cannot be summarized on device, matching Flutter `_aiSnapshot()`. */
  archived?: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  canSummarize?: boolean;
  canEditNote?: boolean;
  deviceSupported?: boolean;
  discoveringModels?: boolean;
  installedModels?: readonly NoteSummaryInstalledModel[];
  /** Optional host-controlled run state for streaming updates across renders. */
  run?: NoteSummaryRunState | null;
  saving?: boolean;
  onGenerate: (
    request: NoteSummaryGenerateRequest,
    sink: NoteSummaryStreamSink
  ) => void | string | Promise<string | void>;
  onStop?: (request: NoteSummaryStopRequest) => void | Promise<void>;
  onAppend: (
    request: NoteSummaryAppendRequest
  ) => NoteSummaryAppendResult | Promise<NoteSummaryAppendResult>;
  onRetry?: () => void;
  onClose: () => void;
}

export function NoteSummaryReviewSheet(props: NoteSummaryReviewSheetProps) {
  if (props.locked) {
    return null;
  }

  return (
    <NoteSummaryReviewSheetBody
      key={buildNoteSummaryScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteSummaryReviewSheetBody({
  visible,
  scopeKey,
  noteId,
  locked,
  noteText,
  noteRevision = null,
  archived = false,
  status = 'ready',
  offline = false,
  errorBanner = null,
  locale = 'en',
  canSummarize = false,
  canEditNote = false,
  deviceSupported = true,
  discoveringModels = false,
  installedModels,
  run = null,
  saving = false,
  onGenerate,
  onStop,
  onAppend,
  onRetry,
  onClose,
}: NoteSummaryReviewSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = !canSummarize || status === 'no-permission';

  const ctrl = useNoteSummaryController({
    visible,
    scopeKey,
    noteId,
    locked,
    noteText,
    noteRevision,
    archived,
    isNoPermission,
    canEditNote,
    deviceSupported,
    discoveringModels,
    installedModels,
    run,
    saving,
    onGenerate,
    onStop,
    onAppend,
    onClose,
  });

  const hideFooter =
    isNoPermission ||
    (status === 'loading' && !ctrl.draftSummary && !ctrl.streamingText) ||
    (status === 'error' && !ctrl.draftSummary && !ctrl.streamingText);

  const generateButtonDisabled = ctrl.isBusy
    ? ctrl.isAppending
    : ctrl.isAppending ||
      ctrl.appendAttempted ||
      discoveringModels ||
      !deviceSupported ||
      !ctrl.selectedModelId ||
      archived ||
      !noteId;

  return (
    <>
      <Sheet
        testID="note-summary-review-sheet"
        visible={visible}
        onClose={ctrl.handleRequestClose}
        title={isNoPermission ? m.notesTitle : m.notesLocalAiTitle}
        closeLabel={m.commonClose}
        dismissDisabled={ctrl.isAppending}
        footer={
          hideFooter ? undefined : (
            <View style={[styles.footer, { gap: theme.space['2'] }]}>
              <Button
                testID="note-summary-generate-button"
                label={
                  ctrl.isBusy ? m.notesLocalAiStop : m.notesLocalAiGenerate
                }
                icon={ctrl.isBusy ? 'stop-circle-outline' : 'sparkles-outline'}
                variant={ctrl.isBusy ? 'secondary' : 'primary'}
                disabled={generateButtonDisabled}
                onPress={ctrl.isBusy ? ctrl.handleStop : ctrl.handleGenerate}
                fullWidth
              />
              <Button
                testID="note-summary-append-button"
                label={m.notesLocalAiAppend}
                icon="add-outline"
                variant="outline"
                loading={ctrl.isAppending}
                disabled={!ctrl.canAppend}
                onPress={ctrl.handleAppendPress}
                fullWidth
              />
              <Button
                testID="note-summary-discard-button"
                label={m.notesLocalAiDiscard}
                variant="ghost"
                disabled={ctrl.isAppending}
                onPress={ctrl.handleDiscardImmediate}
                fullWidth
              />
            </View>
          )
        }
      >
        <NoteSummaryReviewBody
          locked={locked}
          status={status}
          isNoPermission={isNoPermission}
          offline={offline}
          errorBanner={errorBanner}
          locale={locale}
          deviceSupported={deviceSupported}
          discoveringModels={discoveringModels}
          verifiedModels={ctrl.verifiedModels}
          selectedModelId={ctrl.selectedModelId}
          phase={ctrl.phase}
          failure={ctrl.failure}
          saveFailed={ctrl.saveFailed}
          noteChangedSinceRun={ctrl.noteChangedSinceRun}
          streamingText={ctrl.streamingText}
          draftSummary={ctrl.draftSummary}
          isBusy={ctrl.isBusy}
          isAppending={ctrl.isAppending}
          appendAttempted={ctrl.appendAttempted}
          appendCompleted={ctrl.appendCompleted}
          canEditNote={canEditNote}
          onSelectModel={ctrl.handleSelectModel}
          onChangeDraftSummary={ctrl.handleChangeDraftSummary}
          onRetry={onRetry}
        />
      </Sheet>

      <Dialog
        testID="note-summary-note-changed-dialog"
        visible={ctrl.confirmNoteChangedOpen}
        title={m.notesLocalAiNoteChangedTitle}
        description={m.notesLocalAiNoteChangedDescription}
        confirmLabel={m.notesLocalAiAppend}
        cancelLabel={m.commonCancel}
        confirmLoading={ctrl.isAppending}
        onCancel={() => ctrl.setConfirmNoteChangedOpen(false)}
        onConfirm={ctrl.executeAppend}
      />

      <Dialog
        testID="note-summary-discard-dialog"
        visible={ctrl.confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => ctrl.setConfirmDiscardOpen(false)}
        onConfirm={() => {
          ctrl.setConfirmDiscardOpen(false);
          ctrl.handleDiscardImmediate();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  footer: {
    width: '100%',
  },
});
