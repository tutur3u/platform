import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import { formatDateKey, getZonedParts } from '../../logic/shared/zonedTime';
import {
  Badge,
  Banner,
  Button,
  Card,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { HabitExerciseBlockCard } from './HabitExerciseBlockCard';
import {
  buildDefaultWorkoutBlock,
  computeWorkoutBlockTotals,
  extractUnknownBlockProps,
  validateAndBuildWorkoutBlocksPayload,
  workoutDraftEquals,
  type WorkoutBlockFieldErrors,
  type WorkoutEditorDraft,
} from './habitExerciseBlockModel';
import { formatHabitCompactNumber } from './habitTemplates';
import type {
  HabitExerciseBlockDraft,
  HabitExerciseBlockWithExtras,
  HabitWorkoutBlocksSavePayload,
} from './partsTypes';
import { useReportUnsaved } from './useReportUnsaved';

type WorkoutTouchedKey = 'entryDate' | 'blocks' | 'note' | 'tagsText';

function mergeUntouchedWorkoutDraft(
  current: WorkoutEditorDraft,
  incoming: WorkoutEditorDraft,
  touched: ReadonlySet<WorkoutTouchedKey>
): WorkoutEditorDraft {
  return {
    entryDate: touched.has('entryDate')
      ? current.entryDate
      : incoming.entryDate,
    blocks: touched.has('blocks') ? current.blocks : incoming.blocks,
    note: touched.has('note') ? current.note : incoming.note,
    tagsText: touched.has('tagsText') ? current.tagsText : incoming.tagsText,
  };
}

export interface HabitExerciseBlocksEditorProps {
  /** Account and workspace scope key; changing it resets drafts, dialogs, and errors. */
  scopeKey: string;
  /** Owning habit id; changing it resets drafts, dialogs, and errors. */
  habitId: string | null;
  /** Person's IANA time zone (required, no default) used to resolve today's date. */
  timeZone: string;
  now?: Date;
  visible?: boolean;
  trackerName?: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  defaultSets?: number | null;
  defaultReps?: number | null;
  defaultWeightUnit?: string | null;
  supportedUnits?: readonly string[];
  initialBlocks?: readonly HabitExerciseBlockWithExtras[];
  initialEntryDate?: string | null;
  defaultEntryDate?: string;
  initialNote?: string;
  initialTags?: string;
  /** Unshown entry values (e.g. non-workout schema fields) carried through on save. */
  preservedValues?: Readonly<Record<string, unknown>>;
  /** Unknown fields on the entry record carried through on save. */
  preservedFields?: Readonly<Record<string, unknown>>;
  canManage?: boolean;
  standalone?: boolean;
  onSave?: (payload: HabitWorkoutBlocksSavePayload) => void | Promise<void>;
  onPickEntryDate?: (current: string) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  /** Told whether something typed is not saved yet. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** Above the fields, for what has to be known before saving. */
  notice?: React.ReactNode;
  errorDescription?: string;
  testID?: string;
}

export function HabitExerciseBlocksEditor({
  scopeKey,
  habitId,
  timeZone,
  now,
  visible = true,
  trackerName,
  status = 'ready',
  offline = false,
  errorBanner,
  locale = 'en',
  defaultSets,
  defaultReps,
  defaultWeightUnit,
  supportedUnits,
  initialBlocks,
  initialEntryDate,
  defaultEntryDate,
  initialNote = '',
  initialTags = '',
  preservedValues,
  preservedFields,
  canManage = false,
  standalone = true,
  onSave,
  onPickEntryDate,
  onBack,
  onRetry,
  onUnsavedChange,
  notice,
  errorDescription,
  testID = 'habit-workout-blocks-editor',
}: HabitExerciseBlocksEditorProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const lastKnownHabitRef = useRef<{
    scopeKey: string;
    habitId: string | null;
  }>({
    scopeKey,
    habitId,
  });
  if (lastKnownHabitRef.current.scopeKey !== scopeKey) {
    lastKnownHabitRef.current = { scopeKey, habitId };
  } else if (habitId !== null) {
    lastKnownHabitRef.current = { scopeKey, habitId };
  }
  const effectiveHabitId =
    habitId ??
    (status === 'loading' ? lastKnownHabitRef.current.habitId : null);

  const isNoPermission = status === 'no-permission';
  const isReady = status === 'ready' || (offline && Boolean(effectiveHabitId));
  const identity = `${scopeKey}::${effectiveHabitId ?? 'none'}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const lastSaveIdentityRef = useRef(identity);
  const nextBlockSeqRef = useRef(1);

  const [sessionNow, setSessionNow] = useState<Date>(() => new Date());
  const prevOpenStateRef = useRef({ visible, identity, timeZone });
  const effectiveNow = now ?? sessionNow;
  const fallbackDate =
    defaultEntryDate ?? formatDateKey(getZonedParts(effectiveNow, timeZone));

  const resolvedDefaultSets = defaultSets && defaultSets >= 1 ? defaultSets : 4;
  const resolvedDefaultReps = defaultReps && defaultReps >= 1 ? defaultReps : 8;
  const unitChoices = useMemo<readonly string[]>(() => {
    const cleaned = (supportedUnits ?? [])
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (cleaned.length > 0) return cleaned;
    return [defaultWeightUnit?.trim() || 'kg'];
  }, [defaultWeightUnit, supportedUnits]);
  const resolvedDefaultUnit =
    defaultWeightUnit?.trim() || unitChoices[0] || 'kg';

  const unitOptions = useMemo<readonly SelectOption<string>[]>(
    () => unitChoices.map((unit) => ({ value: unit, label: unit })),
    [unitChoices]
  );

  const source = useMemo<WorkoutEditorDraft>(() => {
    const entryDate = initialEntryDate?.trim() || fallbackDate;
    const decimal = locale === 'vi' ? ',' : '.';
    const blocks: HabitExerciseBlockDraft[] =
      initialBlocks && initialBlocks.length > 0
        ? initialBlocks.map((block, index) => ({
            id: `block-init-${index}`,
            exerciseName: block.exerciseName,
            setsText: String(block.sets),
            repsText: String(block.reps),
            weightText:
              block.weight !== null && block.weight !== undefined
                ? toAmountInputText(String(block.weight), decimal)
                : '',
            unit: block.unit?.trim() || resolvedDefaultUnit,
            notes: block.notes ?? null,
            unknownFields: extractUnknownBlockProps(block),
          }))
        : [
            buildDefaultWorkoutBlock(
              'block-default-0',
              resolvedDefaultSets,
              resolvedDefaultReps,
              resolvedDefaultUnit
            ),
          ];
    return { entryDate, blocks, note: initialNote, tagsText: initialTags };
  }, [
    fallbackDate,
    initialBlocks,
    initialEntryDate,
    initialNote,
    initialTags,
    locale,
    resolvedDefaultReps,
    resolvedDefaultSets,
    resolvedDefaultUnit,
  ]);

  const draft = useHydratedDraft<WorkoutEditorDraft>({
    source,
    ready: isReady,
    identity,
    isEqual: workoutDraftEquals,
  });
  const { reset: resetDraft, setValues: setDraftValues } = draft;
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;
  const touchedKeysRef = useRef<Set<WorkoutTouchedKey>>(new Set());
  const lastReadySourceRef = useRef<WorkoutEditorDraft>(source);
  const prevSourceRef = useRef({ identity, source });
  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const [formError, setFormError] = useState<string | null>(null);
  const [blockErrors, setBlockErrors] = useState<
    Readonly<Record<string, WorkoutBlockFieldErrors>>
  >({});
  const [noteError, setNoteError] = useState<string | null>(null);
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const isDirty = !workoutDraftEquals(draft.values, lastReadySourceRef.current);
  useReportUnsaved(isDirty, onUnsavedChange);

  useEffect(() => {
    const prev = prevOpenStateRef.current;
    const justOpened = !prev.visible && visible;
    const contextChanged =
      prev.identity !== identity || prev.timeZone !== timeZone;
    prevOpenStateRef.current = { visible, identity, timeZone };
    if (justOpened || contextChanged) {
      setSessionNow(new Date());
      if (justOpened) {
        touchedKeysRef.current.clear();
        setFormError(null);
        setBlockErrors({});
        setNoteError(null);
        setTagsError(null);
        setConfirmDiscardOpen(false);
        lastReadySourceRef.current = sourceRef.current;
        resetDraft(sourceRef.current);
      }
    }
  }, [identity, resetDraft, timeZone, visible]);

  useEffect(() => {
    touchedKeysRef.current.clear();
    setFormError(null);
    setBlockErrors({});
    setNoteError(null);
    setTagsError(null);
    setConfirmDiscardOpen(false);
    lastReadySourceRef.current = sourceRef.current;
    if (!isReadyRef.current) {
      resetDraft(sourceRef.current);
    }
  }, [identity, resetDraft]);

  useEffect(() => {
    if (!isReady) return;
    const prev = prevSourceRef.current;
    prevSourceRef.current = { identity, source };
    if (prev.identity !== identity) {
      lastReadySourceRef.current = source;
      return;
    }
    if (workoutDraftEquals(prev.source, source)) return;
    lastReadySourceRef.current = source;
    if (touchedKeysRef.current.size === 0) {
      resetDraft(source);
    } else {
      setDraftValues((current) =>
        mergeUntouchedWorkoutDraft(current, source, touchedKeysRef.current)
      );
    }
  }, [identity, isReady, resetDraft, setDraftValues, source]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (lastSaveIdentityRef.current !== identityRef.current) return;
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.commonSomethingWentWrong;
      setFormError(message);
    },
  });
  const isSaving = saveLock.isLocked;
  const canEdit = canManage && !isSaving;

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (isSaving) return true;
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [confirmDiscardOpen, isDirty, isSaving, onBack]);

  const totals = useMemo(
    () => computeWorkoutBlockTotals(draft.values.blocks, locale),
    [draft.values.blocks, locale]
  );

  const updateBlock = (
    blockId: string,
    updater: (block: HabitExerciseBlockDraft) => HabitExerciseBlockDraft
  ) => {
    touchedKeysRef.current.add('blocks');
    setFormError(null);
    setBlockErrors((prev) => {
      if (!prev[blockId]) return prev;
      const next = { ...prev };
      delete next[blockId];
      return next;
    });
    setDraftValues((current) => ({
      ...current,
      blocks: current.blocks.map((item) =>
        item.id === blockId ? updater(item) : item
      ),
    }));
  };

  const handleAddBlock = () => {
    if (!canEdit) return;
    touchedKeysRef.current.add('blocks');
    const seq = nextBlockSeqRef.current;
    nextBlockSeqRef.current += 1;
    setFormError(null);
    setDraftValues((current) => ({
      ...current,
      blocks: [
        ...current.blocks,
        buildDefaultWorkoutBlock(
          `block-added-${seq}`,
          resolvedDefaultSets,
          resolvedDefaultReps,
          resolvedDefaultUnit
        ),
      ],
    }));
  };

  const handleRemoveBlock = (blockId: string) => {
    if (!canEdit || draft.values.blocks.length <= 1) return;
    touchedKeysRef.current.add('blocks');
    setFormError(null);
    setBlockErrors((prev) => {
      if (!prev[blockId]) return prev;
      const next = { ...prev };
      delete next[blockId];
      return next;
    });
    setDraftValues((current) =>
      current.blocks.length <= 1
        ? current
        : {
            ...current,
            blocks: current.blocks.filter((item) => item.id !== blockId),
          }
    );
  };

  const handleSave = () => {
    if (!canEdit || !onSave || !isReady) return;
    const submitted = latestRef.current;
    const result = validateAndBuildWorkoutBlocksPayload({
      submitted,
      locale,
      messages: m,
      preservedValues,
      preservedFields,
    });
    if (!result.ok) {
      setBlockErrors(result.blockErrors);
      setNoteError(result.noteError ?? null);
      setTagsError(result.tagsError ?? null);
      setFormError(result.formError);
      return;
    }

    setBlockErrors({});
    setNoteError(null);
    setTagsError(null);
    setFormError(null);
    const runIdentity = identityRef.current;
    lastSaveIdentityRef.current = runIdentity;
    saveLock.run(async () => {
      await onSave(result.payload);
      if (identityRef.current !== runIdentity) return;
      if (workoutDraftEquals(latestRef.current, submitted)) {
        touchedKeysRef.current.clear();
        lastReadySourceRef.current = submitted;
        resetDraft(submitted);
      }
    });
  };

  const handleBack = () => {
    if (!onBack || isSaving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const content = (
    <View testID={testID} style={{ gap: theme.space['3'] }}>
      {formError ? (
        <Banner testID={`${testID}-error`} title={formError} tone="error" />
      ) : null}

      <Card testID={`${testID}-summary`}>
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="heading">{m.habitsWorkoutSessionTitle}</Text>
          <Text variant="body-sm" tone="muted">
            {m.habitsWorkoutSessionDescription}
          </Text>
          <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
            <Badge
              testID={`${testID}-total-sets`}
              label={`${m.habitsWorkoutTotalSets}: ${totals.totalSets}`}
              tone="blue"
              calm
            />
            <Badge
              testID={`${testID}-total-reps`}
              label={`${m.habitsWorkoutTotalReps}: ${totals.totalReps}`}
              tone="teal"
              calm
            />
            <Badge
              testID={`${testID}-total-volume`}
              label={`${m.habitsWorkoutTotalVolume}: ${formatHabitCompactNumber(
                totals.totalVolume
              )}`}
              tone="green"
              calm
            />
          </View>
        </View>
      </Card>

      {draft.values.blocks.map((block, index) => (
        <HabitExerciseBlockCard
          key={block.id}
          block={block}
          index={index}
          canManage={canEdit}
          canRemove={canEdit && draft.values.blocks.length > 1}
          unitOptions={unitOptions}
          errors={blockErrors[block.id]}
          messages={m}
          testIDPrefix={testID}
          onUpdate={(updater) => updateBlock(block.id, updater)}
          onRemove={() => handleRemoveBlock(block.id)}
        />
      ))}

      {canManage ? (
        <Button
          testID={`${testID}-add`}
          label={m.habitsAddExerciseBlock}
          variant="secondary"
          disabled={isSaving}
          onPress={handleAddBlock}
          fullWidth
        />
      ) : null}

      <DateField
        testID={`${testID}-date`}
        label={m.habitsEntryDateLabel}
        placeholder={m.inputPlaceholderDate}
        disabled={!canEdit || !onPickEntryDate}
        value={draft.values.entryDate}
        onPress={async () => {
          if (!onPickEntryDate) return;
          const runIdentity = identityRef.current;
          const picked = await onPickEntryDate(draft.values.entryDate);
          if (identityRef.current !== runIdentity) return;
          if (typeof picked === 'string' && picked.trim().length > 0) {
            touchedKeysRef.current.add('entryDate');
            setDraftValues((current) => ({
              ...current,
              entryDate: picked.trim(),
            }));
          }
        }}
      />

      <TextArea
        testID={`${testID}-note`}
        label={m.habitsEntryNoteLabel}
        placeholder={m.inputPlaceholderNote}
        editable={canEdit}
        value={draft.values.note}
        errorText={noteError ?? undefined}
        onChangeText={(next) => {
          touchedKeysRef.current.add('note');
          setNoteError(null);
          setFormError(null);
          setDraftValues((current) => ({ ...current, note: next }));
        }}
      />

      <TextField
        testID={`${testID}-tags`}
        label={m.habitsEntryTagsLabel}
        placeholder={m.habitsEntryTagsHint}
        editable={canEdit}
        value={draft.values.tagsText}
        errorText={tagsError ?? undefined}
        onChangeText={(next) => {
          touchedKeysRef.current.add('tagsText');
          setTagsError(null);
          setFormError(null);
          setDraftValues((current) => ({ ...current, tagsText: next }));
        }}
      />

      {canManage && onSave ? (
        <Button
          testID={`${testID}-save`}
          label={m.habitsSaveEntry}
          variant="primary"
          loading={isSaving}
          disabled={isSaving}
          onPress={handleSave}
          fullWidth
        />
      ) : null}

      <Dialog
        testID={`${testID}-discard-dialog`}
        visible={confirmDiscardOpen && !isNoPermission}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedKeysRef.current.clear();
          lastReadySourceRef.current = source;
          resetDraft(source);
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </View>
  );

  const gated = (
    <ScreenStateGate
      status={status}
      offline={offline}
      hasSavedContent={Boolean(habitId)}
      errorBanner={errorBanner}
      onRetry={onRetry}
      labels={{
        loading: m.commonLoading,
        emptyTitle: m.habitsNoEntries,
        errorTitle: m.habitsLoadError,
        errorDescription: errorDescription ?? m.homeSectionLoadFailed,
        retryLabel: m.commonRetry,
        offlineTitle: m.screenOfflineTitle,
        offlineDescription: m.screenOfflineDescription,
        noPermissionTitle: m.screenNoPermissionTitle,
        noPermissionDescription: m.screenNoPermissionDescription,
      }}
    >
      {standalone ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {notice}
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </ScreenStateGate>
  );

  if (!standalone) {
    return gated;
  }

  return (
    <Screen
      title={
        isNoPermission
          ? m.habitsTitle
          : trackerName?.trim()
            ? `${m.habitsLogEntryTitle} · ${trackerName.trim()}`
            : m.habitsLogEntryTitle
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      {gated}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
