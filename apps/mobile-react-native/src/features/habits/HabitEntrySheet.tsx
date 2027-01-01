import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  Sheet,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  HabitEntryDraft,
  HabitEntryFieldErrors,
  HabitEntrySheetProps,
} from './entryTypes';
import { HabitEntryComposerSwitch } from './HabitEntryAllFieldsComposer';
import {
  HabitDeleteEntryDialog,
  HabitEntryDetailsCard,
  HabitEntryFooterSummary,
  HabitEntryHeroCard,
} from './HabitEntrySummaryChrome';
import {
  applyHabitQuickIncrement,
  buildEntryDeleteTarget,
  buildInitialEntryDraft,
  computeServerDroppedEntryFields,
  entryDraftEquals,
  mergeUntouchedEntryDraft,
  resolveErrorMessage,
  resolveHabitEntryToday,
  validateAndBuildHabitEntryPayload,
} from './habitEntryModel';
import { useReportUnsaved } from './useReportUnsaved';

const EMPTY_FIELD_ERRORS: HabitEntryFieldErrors = { fields: {} };

export function HabitEntrySheet({
  scopeKey,
  tracker,
  initialEntry = null,
  initialDate = null,
  currentPeriodTotal = 0,
  latestValue = null,
  latestOccurredAt = null,
  timeZone,
  now,
  fieldBounds,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  canManage = false,
  presentation = 'screen',
  visible = true,
  onSave,
  onDeleteEntry,
  onPickEntryDate,
  onClose,
  onBack,
  onRetry,
  onUnsavedChange,
  notice,
  testID = 'habit-entry-sheet',
}: HabitEntrySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [sessionNow, setSessionNow] = useState<Date>(() => new Date());
  const effectiveNow = now ?? sessionNow;
  const todayDateKey = useMemo(
    () => resolveHabitEntryToday(effectiveNow, timeZone),
    [effectiveNow, timeZone]
  );

  const isNoPermission = status === 'no-permission';
  const hasTracker = tracker !== null;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasTracker ? 'empty' : status;
  const isReady =
    effectiveStatus === 'ready' || (offline && hasTracker && !isNoPermission);
  const isEditing = initialEntry !== null;

  const lastKnownRecordRef = useRef<{
    scopeKey: string;
    trackerId: string | null;
    entryId: string | null;
  }>({
    scopeKey,
    trackerId: tracker?.id ?? null,
    entryId: initialEntry?.id ?? null,
  });
  if (lastKnownRecordRef.current.scopeKey !== scopeKey) {
    lastKnownRecordRef.current = {
      scopeKey,
      trackerId: tracker?.id ?? null,
      entryId: initialEntry?.id ?? null,
    };
  } else if (tracker !== null) {
    lastKnownRecordRef.current = {
      scopeKey,
      trackerId: tracker.id,
      entryId: initialEntry?.id ?? null,
    };
  }
  const effectiveTrackerId =
    tracker?.id ?? lastKnownRecordRef.current.trackerId;
  const effectiveEntryId =
    tracker !== null
      ? (initialEntry?.id ?? null)
      : lastKnownRecordRef.current.entryId;

  const identity = `${scopeKey}::${effectiveTrackerId ?? 'none'}::${effectiveEntryId ?? 'new'}`;
  const scopeOwnerKey = `${scopeKey}::${effectiveTrackerId ?? 'none'}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const lastSaveIdentityRef = useRef(identity);
  const lastDeleteIdentityRef = useRef(identity);
  const prevScopeOwnerRef = useRef(scopeOwnerKey);
  const prevVisibleRef = useRef(visible);

  const source = useMemo<HabitEntryDraft>(
    () =>
      buildInitialEntryDraft({
        tracker,
        initialEntry,
        // The total is that of today.
        currentPeriodTotal:
          initialDate && initialDate !== todayDateKey ? 0 : currentPeriodTotal,
        todayDateKey: initialDate ?? todayDateKey,
        locale,
      }),
    [
      tracker,
      initialEntry,
      initialDate,
      currentPeriodTotal,
      todayDateKey,
      locale,
    ]
  );

  const draft = useHydratedDraft<HabitEntryDraft>({
    source,
    ready: isReady,
    identity,
    isEqual: entryDraftEquals,
  });
  const { reset: resetDraft, setValues: setDraftValues } = draft;
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const lastReadySourceRef = useRef<HabitEntryDraft>(source);
  const prevSourceRef = useRef({ identity, source });
  const touchedKeysRef = useRef<Set<string>>(new Set());

  const [fieldErrors, setFieldErrors] =
    useState<HabitEntryFieldErrors>(EMPTY_FIELD_ERRORS);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const isDirty = !entryDraftEquals(draft.values, lastReadySourceRef.current);
  useReportUnsaved(isDirty, onUnsavedChange);
  const wasVisible = prevVisibleRef.current;

  useEffect(() => {
    const prevVisible = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (!prevVisible && visible) {
      setSessionNow(new Date());
      touchedKeysRef.current = new Set();
      setFieldErrors(EMPTY_FIELD_ERRORS);
      setFormError(null);
      setConfirmDiscardOpen(false);
      setConfirmDeleteOpen(false);
      setDeleteError(null);
      lastReadySourceRef.current = sourceRef.current;
      resetDraft(sourceRef.current);
    }
  }, [resetDraft, visible]);

  useEffect(() => {
    setSessionNow(new Date());
    touchedKeysRef.current = new Set();
    setFieldErrors(EMPTY_FIELD_ERRORS);
    setFormError(null);
    setConfirmDiscardOpen(false);
    setConfirmDeleteOpen(false);
    setDeleteError(null);
    lastReadySourceRef.current = sourceRef.current;
    resetDraft(sourceRef.current);
  }, [identity, resetDraft]);

  useEffect(() => {
    if (prevScopeOwnerRef.current === scopeOwnerKey) return;
    prevScopeOwnerRef.current = scopeOwnerKey;
    if (presentation === 'sheet' && wasVisible && visible) {
      onClose?.();
    }
  }, [onClose, presentation, scopeOwnerKey, visible, wasVisible]);

  useEffect(() => {
    if (!canManage || isNoPermission) {
      setConfirmDeleteOpen(false);
      setDeleteError(null);
    }
  }, [canManage, isNoPermission]);

  useEffect(() => {
    if (!isReady) return;
    const prev = prevSourceRef.current;
    prevSourceRef.current = { identity, source };
    if (prev.identity !== identity) {
      lastReadySourceRef.current = source;
      return;
    }
    if (entryDraftEquals(prev.source, source)) return;

    lastReadySourceRef.current = source;
    if (touchedKeysRef.current.size === 0) {
      resetDraft(source);
      return;
    }

    setDraftValues((current) =>
      mergeUntouchedEntryDraft(current, source, touchedKeysRef.current)
    );
  }, [identity, isReady, resetDraft, setDraftValues, source]);

  const dismissHandler =
    presentation === 'sheet' ? (onClose ?? onBack) : (onBack ?? onClose);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (lastSaveIdentityRef.current !== identityRef.current) return;
      setFormError(resolveErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const deleteLock = useSubmitLock({
    onError: (error) => {
      if (lastDeleteIdentityRef.current !== identityRef.current) return;
      setDeleteError(resolveErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const isBusy = saveLock.isLocked || deleteLock.isLocked;

  useEffect(() => {
    if (!dismissHandler) return;
    if (presentation === 'sheet' && !visible) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (isBusy) return true;
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false);
          return true;
        }
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (isDirty && !isNoPermission) {
          setConfirmDiscardOpen(true);
          return true;
        }
        dismissHandler();
        return true;
      }
    );
    return () => subscription.remove();
  }, [
    confirmDeleteOpen,
    confirmDiscardOpen,
    dismissHandler,
    isDirty,
    isBusy,
    isNoPermission,
    presentation,
    visible,
  ]);

  const droppedFields = useMemo(
    () =>
      computeServerDroppedEntryFields(
        tracker,
        initialEntry,
        draft.values.selectFields
      ),
    [draft.values.selectFields, initialEntry, tracker]
  );

  const deleteTarget = useMemo(
    () =>
      tracker && initialEntry
        ? buildEntryDeleteTarget(tracker, initialEntry, m)
        : null,
    [initialEntry, m, tracker]
  );

  const clearFieldError = (fieldKey: string) => {
    setFormError(null);
    setFieldErrors((prev) => {
      if (!prev.fields[fieldKey]) return prev;
      const nextFields = { ...prev.fields };
      delete nextFields[fieldKey];
      return { ...prev, fields: nextFields };
    });
  };

  const handleFieldTextChange = (fieldKey: string, next: string) => {
    touchedKeysRef.current.add(`field:${fieldKey}`);
    clearFieldError(fieldKey);
    setDraftValues((current) => ({
      ...current,
      fieldTexts: { ...current.fieldTexts, [fieldKey]: next },
    }));
  };

  const handleBooleanFieldChange = (fieldKey: string, next: boolean) => {
    touchedKeysRef.current.add(`field:${fieldKey}`);
    clearFieldError(fieldKey);
    setDraftValues((current) => ({
      ...current,
      booleanFields: { ...current.booleanFields, [fieldKey]: next },
    }));
  };

  const handleSelectFieldChange = (fieldKey: string, next: string) => {
    touchedKeysRef.current.add(`field:${fieldKey}`);
    clearFieldError(fieldKey);
    setDraftValues((current) => ({
      ...current,
      selectFields: { ...current.selectFields, [fieldKey]: next },
    }));
  };

  const handleCheckToggle = (next: boolean) => {
    touchedKeysRef.current.add('checkValue');
    setFormError(null);
    setDraftValues((current) => ({ ...current, checkValue: next }));
  };

  const handleQuickIncrement = (amount: number) => {
    if (!tracker || !canManage || isBusy) return;
    const key = tracker.primaryMetricKey;
    const result = applyHabitQuickIncrement(
      latestDraftRef.current.fieldTexts[key] ?? '',
      amount,
      locale,
      fieldBounds?.[key],
      m
    );
    if (!result.ok) {
      setFieldErrors((prev) => ({
        ...prev,
        fields: { ...prev.fields, [key]: result.error },
      }));
      return;
    }
    handleFieldTextChange(key, result.nextText);
  };

  const handlePickDate = async () => {
    if (!onPickEntryDate || !canManage || isBusy) return;
    const runIdentity = identityRef.current;
    const picked = await onPickEntryDate(latestDraftRef.current.entryDate);
    if (identityRef.current !== runIdentity) return;
    if (typeof picked === 'string' && picked.trim().length > 0) {
      touchedKeysRef.current.add('entryDate');
      setFormError(null);
      setFieldErrors((prev) =>
        prev.entryDate ? { ...prev, entryDate: undefined } : prev
      );
      setDraftValues((current) => ({ ...current, entryDate: picked.trim() }));
    }
  };

  const handleSave = () => {
    if (!tracker || !canManage || !onSave || !isReady || isBusy) return;
    if (tracker.composerMode === 'workout_session') return;

    const submitted = latestDraftRef.current;
    const result = validateAndBuildHabitEntryPayload({
      tracker,
      draft: submitted,
      initialEntry,
      locale,
      messages: m,
      fieldBounds,
    });

    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      setFormError(result.formError);
      return;
    }

    setFieldErrors(EMPTY_FIELD_ERRORS);
    setFormError(null);
    const runIdentity = identityRef.current;
    lastSaveIdentityRef.current = runIdentity;

    saveLock.run(async () => {
      await onSave(result.payload);
      if (identityRef.current !== runIdentity) return;
      if (entryDraftEquals(latestDraftRef.current, submitted)) {
        touchedKeysRef.current = new Set();
        lastReadySourceRef.current = submitted;
        resetDraft(submitted);
        dismissHandler?.();
      }
    });
  };

  const handleConfirmDelete = () => {
    if (!initialEntry || !canManage || !onDeleteEntry || isBusy) return;
    const runIdentity = identityRef.current;
    lastDeleteIdentityRef.current = runIdentity;
    setDeleteError(null);
    deleteLock.run(async () => {
      await onDeleteEntry(initialEntry.id);
      if (identityRef.current !== runIdentity) return;
      setConfirmDeleteOpen(false);
      touchedKeysRef.current = new Set();
      lastReadySourceRef.current = sourceRef.current;
      resetDraft(sourceRef.current);
      dismissHandler?.();
    });
  };

  const handleDismissRequest = () => {
    if (!dismissHandler || isBusy) return;
    if (isDirty && !isNoPermission) {
      setConfirmDiscardOpen(true);
      return;
    }
    dismissHandler();
  };

  const canSubmit =
    canManage &&
    Boolean(onSave) &&
    tracker !== null &&
    tracker.composerMode !== 'workout_session';
  const showDeleteButton =
    isEditing && canManage && Boolean(onDeleteEntry) && tracker !== null;

  const formBody = tracker ? (
    <View testID={testID} style={{ gap: theme.space['3'] }}>
      {notice}
      {formError ? (
        <Banner testID={`${testID}-error`} title={formError} tone="error" />
      ) : null}

      {droppedFields.length > 0 ? (
        <Banner
          testID={`${testID}-dropped-fields-warning`}
          tone="warning"
          title={m.habitsEntryDroppedFieldsTitle}
          description={formatMessage(m.habitsEntryDroppedFieldsDescription, {
            fields: droppedFields.map((item) => item.label).join(', '),
          })}
        />
      ) : null}

      <HabitEntryHeroCard
        tracker={tracker}
        currentPeriodTotal={currentPeriodTotal}
        latestValue={latestValue}
        latestOccurredAt={latestOccurredAt}
        timeZone={timeZone}
        messages={m}
        testID={`${testID}-hero`}
      />

      <HabitEntryComposerSwitch
        tracker={tracker}
        draft={draft.values}
        latestValue={latestValue}
        fieldErrors={fieldErrors.fields}
        canManage={canManage}
        disabled={isBusy}
        messages={m}
        onCheckToggle={handleCheckToggle}
        onQuickIncrement={handleQuickIncrement}
        onChangeFieldText={handleFieldTextChange}
        onChangeBooleanField={handleBooleanFieldChange}
        onChangeSelectField={handleSelectFieldChange}
        testIDPrefix={testID}
      />

      <HabitEntryDetailsCard
        entryDate={draft.values.entryDate}
        note={draft.values.note}
        tagsText={draft.values.tagsText}
        entryDateError={fieldErrors.entryDate}
        noteError={fieldErrors.note}
        tagsError={fieldErrors.tags}
        canManage={canManage}
        disabled={isBusy}
        canPickDate={Boolean(onPickEntryDate)}
        messages={m}
        onPickDate={handlePickDate}
        onChangeNote={(next) => {
          touchedKeysRef.current.add('note');
          setFormError(null);
          setFieldErrors((prev) =>
            prev.note ? { ...prev, note: undefined } : prev
          );
          setDraftValues((current) => ({ ...current, note: next }));
        }}
        onChangeTags={(next) => {
          touchedKeysRef.current.add('tagsText');
          setFormError(null);
          setFieldErrors((prev) =>
            prev.tags ? { ...prev, tags: undefined } : prev
          );
          setDraftValues((current) => ({ ...current, tagsText: next }));
        }}
        testIDPrefix={testID}
      />

      {showDeleteButton ? (
        <Button
          testID={`${testID}-delete`}
          label={m.habitsDeleteEntryAction}
          variant="destructive"
          disabled={isBusy}
          onPress={() => {
            setDeleteError(null);
            setConfirmDeleteOpen(true);
          }}
          fullWidth
        />
      ) : null}
    </View>
  ) : null;

  const footer =
    !isNoPermission && isReady && tracker ? (
      <View
        testID={`${testID}-footer`}
        style={[
          styles.footerContainer,
          {
            gap: theme.space['2'],
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.surface,
            paddingHorizontal:
              presentation === 'screen' ? theme.mobile.gutter : 0,
            paddingVertical: theme.space['3'],
          },
        ]}
      >
        <HabitEntryFooterSummary
          tracker={tracker}
          currentPeriodTotal={currentPeriodTotal}
          latestValue={latestValue}
          messages={m}
          testID={`${testID}-footer-summary`}
        />
        {canSubmit ? (
          <Button
            testID={`${testID}-save`}
            label={m.habitsSaveEntry}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={isBusy}
            onPress={handleSave}
            fullWidth
          />
        ) : null}
      </View>
    ) : null;

  const dialogs = (
    <>
      <Dialog
        testID={`${testID}-discard-dialog`}
        visible={confirmDiscardOpen && !isNoPermission}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedKeysRef.current = new Set();
          resetDraft(lastReadySourceRef.current);
          setConfirmDiscardOpen(false);
          dismissHandler?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      <HabitDeleteEntryDialog
        testID={`${testID}-delete-dialog`}
        visible={confirmDeleteOpen && !isNoPermission && canManage}
        target={deleteTarget}
        errorMessage={deleteError}
        confirmLoading={deleteLock.isLocked}
        messages={m}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (deleteLock.isLocked) return;
          setConfirmDeleteOpen(false);
          setDeleteError(null);
        }}
      />
    </>
  );

  const gated = (
    <ScreenStateGate
      status={effectiveStatus}
      offline={offline}
      hasSavedContent={hasTracker}
      errorBanner={errorBanner}
      onRetry={onRetry}
      labels={{
        loading: m.commonLoading,
        emptyTitle: m.habitsEmptyTitle,
        errorTitle: m.habitsLoadError,
        errorDescription: errorDescription ?? m.homeSectionLoadFailed,
        retryLabel: m.commonRetry,
        offlineTitle: m.screenOfflineTitle,
        offlineDescription: m.screenOfflineDescription,
        noPermissionTitle: m.screenNoPermissionTitle,
        noPermissionDescription: m.screenNoPermissionDescription,
      }}
    >
      {presentation === 'screen' ? (
        <View style={styles.flex}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              paddingBottom: theme.space['6'],
            }}
          >
            {formBody}
          </ScrollView>
          {footer}
        </View>
      ) : (
        formBody
      )}
    </ScreenStateGate>
  );

  const headerTitle = isNoPermission
    ? m.habitsTitle
    : isEditing
      ? m.habitsEditEntryTitle
      : m.habitsLogEntryTitle;
  const headerSubtitle = isNoPermission ? undefined : tracker?.name;

  if (presentation === 'sheet') {
    return (
      <>
        <Sheet
          testID={`${testID}-modal`}
          visible={visible}
          onClose={handleDismissRequest}
          title={
            headerSubtitle ? `${headerTitle} · ${headerSubtitle}` : headerTitle
          }
          closeLabel={m.commonClose}
          dismissDisabled={isBusy}
          footer={footer}
        >
          {gated}
        </Sheet>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <Screen
        title={headerTitle}
        subtitle={headerSubtitle}
        onBack={dismissHandler ? handleDismissRequest : undefined}
        backLabel={m.navBack}
        avoidKeyboard
      >
        {gated}
      </Screen>
      {dialogs}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerContainer: { borderTopWidth: StyleSheet.hairlineWidth },
});
