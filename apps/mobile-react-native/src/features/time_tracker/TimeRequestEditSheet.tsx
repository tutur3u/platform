import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/zonedTime';
import { MAX_PROOF_IMAGES } from '../../logic/time-tracker/validation';
import {
  Banner,
  Button,
  Card,
  DateField,
  Dialog,
  ScreenStateGate,
  Sheet,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  computeWholeSecondDuration,
  extractSafeErrorMessage,
  formatWholeSecondsDetailed,
  formatZonedDateTimeDisplay,
  isoToZonedWallInput,
  parseZonedWallInputToUtcMs,
} from './partsHelpers';
import type {
  TimeRequestEditRecord,
  TimeRequestFullEditPayload,
  TimeRequestProofImage,
} from './partsTypes';
import { TimeRequestProofEditor } from './TimeRequestProofEditor';

export interface TimeRequestEditSheetProps {
  /** Account and workspace scope key; changing it resets drafts, closes dialogs, and ignores late results. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** IANA timezone used to edit and resolve wall-clock start/end times via shared zonedTime. */
  timeZone?: string;
  request: TimeRequestEditRecord | null;
  canManage?: boolean;
  canEdit?: boolean;
  requireProofImage?: boolean;
  maxProofImages?: number;
  onPickFromGallery?: (
    remainingSlots: number
  ) =>
    | readonly TimeRequestProofImage[]
    | null
    | undefined
    | Promise<readonly TimeRequestProofImage[] | null | undefined>;
  onTakePhoto?: () =>
    | TimeRequestProofImage
    | null
    | undefined
    | Promise<TimeRequestProofImage | null | undefined>;
  onOpenImage?: (
    image: TimeRequestProofImage,
    verifiedHttpsUrl: string
  ) => void;
  onSave: (
    payload: TimeRequestFullEditPayload,
    requestId: string
  ) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
}

interface RequestEditDraft {
  readonly title: string;
  readonly description: string;
  readonly startDateText: string;
  readonly startTimeText: string;
  readonly endDateText: string;
  readonly endTimeText: string;
  readonly images: readonly TimeRequestProofImage[];
}

function sameImages(
  a: readonly TimeRequestProofImage[],
  b: readonly TimeRequestProofImage[]
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i]?.id !== b[i]?.id ||
      a[i]?.path !== b[i]?.path ||
      a[i]?.state !== b[i]?.state
    ) {
      return false;
    }
  }
  return true;
}

function isRequestDraftEqual(
  a: RequestEditDraft,
  b: RequestEditDraft
): boolean {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.startDateText === b.startDateText &&
    a.startTimeText === b.startTimeText &&
    a.endDateText === b.endDateText &&
    a.endTimeText === b.endTimeText &&
    sameImages(a.images, b.images)
  );
}

/**
 * Full time-request editor matching Flutter's `EditRequestDialog` (`edit_request_dialog.dart`),
 * editing title, description, zoned start/end times (whole seconds), and proof images while
 * carrying unshown fields through unchanged on save. Closing never changes any running timer.
 */
export function TimeRequestEditSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  timeZone = 'UTC',
  request,
  canManage = true,
  canEdit = true,
  requireProofImage = false,
  maxProofImages = MAX_PROOF_IMAGES,
  onPickFromGallery,
  onTakePhoto,
  onOpenImage,
  onSave,
  onClose,
  onRetry,
}: TimeRequestEditSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [retainedSnapshot, setRetainedSnapshot] = useState<{
    readonly scopeKey: string;
    readonly request: TimeRequestEditRecord;
  } | null>(() => (visible && request ? { scopeKey, request } : null));

  useEffect(() => {
    if (!visible) {
      setRetainedSnapshot(null);
      return;
    }
    if (request) {
      setRetainedSnapshot((prev) =>
        prev && prev.scopeKey === scopeKey && prev.request === request
          ? prev
          : { scopeKey, request }
      );
      return;
    }
    setRetainedSnapshot((prev) =>
      prev && prev.scopeKey !== scopeKey ? null : prev
    );
  }, [visible, scopeKey, request]);

  const activeRequest = visible
    ? (request ??
      (retainedSnapshot && retainedSnapshot.scopeKey === scopeKey
        ? retainedSnapshot.request
        : null))
    : null;

  const statusAllowsEdit =
    activeRequest !== null &&
    (activeRequest.status === 'pending' ||
      activeRequest.status === 'needs_info');
  const effectiveStatus: ScreenStatus =
    !canManage ||
    (status === 'ready' &&
      activeRequest !== null &&
      (!canEdit || !statusAllowsEdit))
      ? 'no-permission'
      : status;

  const sourceDraft = useMemo<RequestEditDraft>(() => {
    const startWall = isoToZonedWallInput(activeRequest?.startTime, timeZone);
    const endWall = isoToZonedWallInput(activeRequest?.endTime, timeZone);
    return {
      title: activeRequest?.title ?? '',
      description: activeRequest?.description ?? '',
      startDateText: startWall?.dateText ?? '',
      startTimeText: startWall?.timeText ?? '',
      endDateText: endWall?.dateText ?? '',
      endTimeText: endWall?.timeText ?? '',
      images: activeRequest?.images
        ? activeRequest.images.map((img) => ({
            ...img,
            isExisting: img.isExisting ?? true,
          }))
        : [],
    };
  }, [activeRequest, timeZone]);

  const recordId = activeRequest?.id ?? 'none';
  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: visible && effectiveStatus === 'ready' && activeRequest !== null,
    identity:
      visible && activeRequest
        ? `${scopeKey}::edit-request::${recordId}`
        : `${scopeKey}::edit-request::closed`,
    isEqual: isRequestDraftEqual,
  });

  const [showStartEditor, setShowStartEditor] = useState(false);
  const [showEndEditor, setShowEndEditor] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const scopeRecordKey = `${scopeKey}::${recordId}`;
  const scopeRecordRef = useRef(scopeRecordKey);
  scopeRecordRef.current = scopeRecordKey;
  const activeSaveKeyRef = useRef<string | null>(null);
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    activeSaveKeyRef.current = null;
    setShowStartEditor(false);
    setShowEndEditor(false);
    setSubmitted(false);
    setSaveError(null);
    setDiscardOpen(false);
  }, [scopeKey, recordId, visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    setRetainedSnapshot(null);
    if (visible) {
      onCloseRef.current();
    }
    // Clear state and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (activeSaveKeyRef.current !== scopeRecordRef.current) return;
      setSaveError(extractSafeErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const originalStartDate = useMemo(
    () => parseTimestamp(activeRequest?.startTime),
    [activeRequest?.startTime]
  );
  const originalEndDate = useMemo(
    () => parseTimestamp(activeRequest?.endTime),
    [activeRequest?.endTime]
  );

  const startUntouched =
    draft.values.startDateText === sourceDraft.startDateText &&
    draft.values.startTimeText === sourceDraft.startTimeText;
  const endUntouched =
    draft.values.endDateText === sourceDraft.endDateText &&
    draft.values.endTimeText === sourceDraft.endTimeText;

  const startMs =
    startUntouched && originalStartDate !== null
      ? originalStartDate.getTime()
      : parseZonedWallInputToUtcMs(
          draft.values.startDateText,
          draft.values.startTimeText,
          timeZone
        );
  const endMs =
    endUntouched && originalEndDate !== null
      ? originalEndDate.getTime()
      : parseZonedWallInputToUtcMs(
          draft.values.endDateText,
          draft.values.endTimeText,
          timeZone
        );
  const durationSeconds =
    startMs !== null && endMs !== null
      ? computeWholeSecondDuration(startMs, endMs)
      : null;

  const startDisplay =
    startMs !== null ? formatZonedDateTimeDisplay(startMs, timeZone) : null;
  const endDisplay =
    endMs !== null ? formatZonedDateTimeDisplay(endMs, timeZone) : null;

  const titleMissing = draft.values.title.trim().length === 0;
  const startInvalid = startMs === null;
  const endInvalid = endMs === null;
  const rangeInvalid =
    startMs !== null && endMs !== null && durationSeconds === null;
  const proofMissing = requireProofImage && draft.values.images.length === 0;

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (effectiveStatus !== 'no-permission' && draft.isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    setSubmitted(true);
    if (
      !activeRequest ||
      effectiveStatus !== 'ready' ||
      saveLock.isLocked ||
      titleMissing ||
      startMs === null ||
      endMs === null ||
      durationSeconds === null ||
      proofMissing
    ) {
      return;
    }

    const current = latestDraftRef.current;
    const initialExistingPaths = activeRequest.images
      .filter((img) => img.isExisting !== false)
      .map((img) => img.path);
    const remainingExistingPaths = current.images
      .filter((img) => img.isExisting)
      .map((img) => img.path);
    const remainingSet = new Set(remainingExistingPaths);
    const removedImages = initialExistingPaths.filter(
      (path) => !remainingSet.has(path)
    );
    const newImagePaths = current.images
      .filter((img) => !img.isExisting)
      .map((img) => img.path.trim())
      .filter((path) => path.length > 0);

    const submittedKey = scopeRecordRef.current;
    activeSaveKeyRef.current = submittedKey;
    setSaveError(null);

    const startTime =
      startUntouched && activeRequest.startTime
        ? activeRequest.startTime
        : new Date(startMs).toISOString();
    const endTime =
      endUntouched && activeRequest.endTime
        ? activeRequest.endTime
        : new Date(endMs).toISOString();

    const payload: TimeRequestFullEditPayload = {
      title: current.title.trim(),
      description: current.description.trim(),
      startTime,
      endTime,
      ...(removedImages.length > 0 ? { removedImages } : {}),
      ...(newImagePaths.length > 0 ? { newImagePaths } : {}),
    };

    const targetRequestId = activeRequest.id;
    saveLock.run(async () => {
      await onSave(payload, targetRequestId);
      if (scopeRecordRef.current !== submittedKey) return;
      draft.reset(current);
      onClose();
    });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={m.timerRequestEditRequest}
        closeLabel={m.commonClose}
        testID="time-request-edit-sheet"
        footer={
          effectiveStatus === 'ready' && activeRequest ? (
            <View style={[styles.row, { gap: theme.space['2'] }]}>
              <View style={styles.flex}>
                <Button
                  testID="time-request-edit-cancel"
                  label={m.profileCancel}
                  variant="outline"
                  disabled={saveLock.isLocked}
                  onPress={handleRequestClose}
                  fullWidth
                />
              </View>
              <View style={styles.flex}>
                <Button
                  testID="time-request-edit-save"
                  label={m.timerSave}
                  variant="primary"
                  loading={saveLock.isLocked}
                  disabled={saveLock.isLocked}
                  onPress={handleSave}
                  fullWidth
                />
              </View>
            </View>
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={
            activeRequest !== null && effectiveStatus === 'ready'
          }
          errorBanner={errorBanner}
          emptyIcon="document-text-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.timerRequestsTitle,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          {activeRequest ? (
            <View style={{ gap: theme.space['3'] }}>
              {saveError ? (
                <Banner
                  testID="time-request-edit-save-error"
                  tone="error"
                  title={saveError}
                />
              ) : null}

              <TextField
                testID="time-request-edit-title"
                label={m.timerSessionTitle}
                placeholder={m.inputPlaceholderTimeTitle}
                editable={!saveLock.isLocked}
                value={draft.values.title}
                errorText={
                  submitted && titleMissing ? m.commonRequired : undefined
                }
                onChangeText={(next) => {
                  setSaveError(null);
                  draft.updateField('title', next);
                }}
              />

              <TextArea
                testID="time-request-edit-description"
                label={m.timerRequestDescription}
                placeholder={m.timerRequestDescriptionOptional}
                editable={!saveLock.isLocked}
                value={draft.values.description}
                minHeight={88}
                onChangeText={(next) => {
                  setSaveError(null);
                  draft.updateField('description', next);
                }}
              />

              <DateField
                testID="time-request-edit-start-field"
                label={m.timerStartTime}
                value={startDisplay}
                placeholder={m.timerSelectStartPlaceholder}
                errorText={
                  submitted && startInvalid ? m.timerInvalidDateTime : undefined
                }
                disabled={saveLock.isLocked}
                onPress={() => setShowStartEditor((prev) => !prev)}
              />

              {showStartEditor ? (
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <View style={styles.flex}>
                    <TextField
                      testID="time-request-edit-start-date"
                      placeholder={m.timerDateInputPlaceholder}
                      editable={!saveLock.isLocked}
                      value={draft.values.startDateText}
                      onChangeText={(next) => {
                        setSaveError(null);
                        draft.updateField('startDateText', next);
                      }}
                    />
                  </View>
                  <View style={styles.timeBox}>
                    <TextField
                      testID="time-request-edit-start-time"
                      placeholder={m.timerTimeInputPlaceholder}
                      editable={!saveLock.isLocked}
                      value={draft.values.startTimeText}
                      onChangeText={(next) => {
                        setSaveError(null);
                        draft.updateField('startTimeText', next);
                      }}
                    />
                  </View>
                </View>
              ) : null}

              <DateField
                testID="time-request-edit-end-field"
                label={m.timerEndTime}
                value={endDisplay}
                placeholder={m.timerSelectEndPlaceholder}
                errorText={
                  submitted && endInvalid
                    ? m.timerInvalidDateTime
                    : rangeInvalid
                      ? m.timerEndAfterStartError
                      : undefined
                }
                disabled={saveLock.isLocked}
                onPress={() => setShowEndEditor((prev) => !prev)}
              />

              {showEndEditor ? (
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <View style={styles.flex}>
                    <TextField
                      testID="time-request-edit-end-date"
                      placeholder={m.timerDateInputPlaceholder}
                      editable={!saveLock.isLocked}
                      value={draft.values.endDateText}
                      onChangeText={(next) => {
                        setSaveError(null);
                        draft.updateField('endDateText', next);
                      }}
                    />
                  </View>
                  <View style={styles.timeBox}>
                    <TextField
                      testID="time-request-edit-end-time"
                      placeholder={m.timerTimeInputPlaceholder}
                      editable={!saveLock.isLocked}
                      value={draft.values.endTimeText}
                      onChangeText={(next) => {
                        setSaveError(null);
                        draft.updateField('endTimeText', next);
                      }}
                    />
                  </View>
                </View>
              ) : null}

              <Card testID="time-request-edit-duration-card">
                <View style={{ gap: theme.space['0.5'] }}>
                  <Text variant="label" tone="muted">
                    {m.timerDuration}
                  </Text>
                  <Text
                    testID="time-request-edit-duration"
                    variant="heading"
                    tone={durationSeconds === null ? 'destructive' : 'default'}
                  >
                    {durationSeconds !== null
                      ? formatWholeSecondsDetailed(durationSeconds, locale)
                      : m.timerInvalidDuration}
                  </Text>
                </View>
              </Card>

              <TimeRequestProofEditor
                scopeKey={scopeKey}
                requestId={activeRequest.id}
                images={draft.values.images}
                maxImages={maxProofImages}
                disabled={saveLock.isLocked}
                locale={locale}
                onPickFromGallery={onPickFromGallery}
                onTakePhoto={onTakePhoto}
                onOpenImage={onOpenImage}
                onChangeImages={(next) => {
                  setSaveError(null);
                  draft.updateField('images', next);
                }}
              />

              {submitted && proofMissing ? (
                <Text
                  testID="time-request-edit-proof-error"
                  variant="small"
                  tone="destructive"
                  accessibilityRole="alert"
                >
                  {m.timerProofOfWorkRequired}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="time-request-edit-discard-dialog"
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeBox: {
    width: 112,
  },
});
