import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  Switch,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import {
  buildHabitFormOptions,
  buildHabitFormSourceDraft,
  EMPTY_HABIT_FORM_ERRORS,
  HABIT_FORM_DRAFT_KEYS,
  habitFormDraftEquals,
  validateAndBuildHabitFormPayload,
  type HabitFormDraft,
  type HabitFormFieldErrors,
} from './habitFormModel';
import { HabitCustomFieldsEditor } from './HabitCustomFieldsEditor';
import { getTodayIsoDate } from './habitNumbers';
import type {
  HabitAggregation,
  HabitComposerMode,
  HabitFormInitialValues,
  HabitFormSavePayload,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTrackingMode,
} from './types';

export interface HabitFormScreenProps {
  status: ScreenStatus;
  /** Account and workspace scope key; changing it drops drafts, dialogs, and errors. */
  scopeKey: string;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  initialValues: HabitFormInitialValues | null;
  /** Optional YYYY-MM-DD fallback for new trackers; defaults to today. */
  defaultStartDate?: string;
  canManage?: boolean;
  /** Lets the person change the habit's fields. */
  editFields?: boolean;
  /** Keys of the fields that entries have values for. */
  fieldKeysWithEntries?: readonly string[];
  onSave?: (payload: HabitFormSavePayload) => void | Promise<void>;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function HabitFormScreen({
  status,
  scopeKey,
  offline = false,
  errorBanner,
  locale = 'en',
  initialValues,
  defaultStartDate,
  canManage = true,
  editFields = false,
  fieldKeysWithEntries,
  onSave,
  onPickStartDate,
  onBack,
  onRetry,
  errorDescription,
}: HabitFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const fallbackStartDateRef = useRef(defaultStartDate ?? getTodayIsoDate());
  const fallbackStartDate = defaultStartDate ?? fallbackStartDateRef.current;

  const isNoPermission = status === 'no-permission';
  const isReady = status === 'ready' || (offline && initialValues !== null);
  const identity = `${scopeKey}::${initialValues?.id ?? 'new-habit'}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const lastSaveIdentityRef = useRef(identity);

  const source = useMemo(
    () => buildHabitFormSourceDraft(initialValues, fallbackStartDate, locale),
    [fallbackStartDate, initialValues, locale]
  );

  const draft = useHydratedDraft<HabitFormDraft>({
    source,
    ready: isReady,
    identity,
    isEqual: habitFormDraftEquals,
  });
  const { reset: resetDraft, setValues: setDraftValues } = draft;
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;
  const touchedFieldsRef = useRef<Set<keyof HabitFormDraft>>(new Set());
  const prevSourceRef = useRef<{ identity: string; source: HabitFormDraft }>({
    identity,
    source,
  });

  const [errors, setErrors] = useState<HabitFormFieldErrors>(
    EMPTY_HABIT_FORM_ERRORS
  );
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const clearFieldError = (field: keyof HabitFormFieldErrors) => {
    setErrors((prev) =>
      prev[field] === null ? prev : { ...prev, [field]: null }
    );
  };

  useEffect(() => {
    touchedFieldsRef.current.clear();
    setConfirmDiscardOpen(false);
    setErrors(EMPTY_HABIT_FORM_ERRORS);
  }, [identity]);

  useEffect(() => {
    if (!isReady) return;
    const prev = prevSourceRef.current;
    prevSourceRef.current = { identity, source };
    if (prev.identity !== identity) return;
    if (habitFormDraftEquals(prev.source, source)) return;

    if (!draft.isDirty) {
      touchedFieldsRef.current.clear();
      if (!habitFormDraftEquals(draft.baseline, source)) {
        resetDraft(source);
      }
      return;
    }

    setDraftValues((current) => {
      let changed = false;
      const next = { ...current };
      for (const key of HABIT_FORM_DRAFT_KEYS) {
        if (
          !touchedFieldsRef.current.has(key) &&
          !Object.is(current[key], source[key])
        ) {
          (next as Record<string, unknown>)[key] = source[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [
    draft.baseline,
    draft.isDirty,
    identity,
    isReady,
    resetDraft,
    setDraftValues,
    source,
  ]);

  const updateField = <K extends keyof HabitFormDraft>(
    key: K,
    value: HabitFormDraft[K]
  ) => {
    touchedFieldsRef.current.add(key);
    draft.updateField(key, value);
  };

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (lastSaveIdentityRef.current !== identityRef.current) return;
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.commonSomethingWentWrong;
      setErrors((prev) => ({ ...prev, form: message }));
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
        if (draft.isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [confirmDiscardOpen, draft.isDirty, isSaving, onBack]);

  const options = useMemo(() => buildHabitFormOptions(m), [m]);

  const primaryMetricOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      draft.values.inputSchema.map((field) => ({
        value: field.key,
        label: field.label.trim().length > 0 ? field.label : field.key,
      })),
    [draft.values.inputSchema]
  );

  const handleSave = () => {
    if (!canManage || !onSave || !isReady) return;
    const submitted = latestRef.current;
    const result = validateAndBuildHabitFormPayload(
      submitted,
      initialValues?.id,
      locale,
      m,
      source
    );
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }

    setErrors(EMPTY_HABIT_FORM_ERRORS);
    const runIdentity = identityRef.current;
    lastSaveIdentityRef.current = runIdentity;

    saveLock.run(async () => {
      await onSave(result.payload);
      if (identityRef.current !== runIdentity) return;
      if (habitFormDraftEquals(latestRef.current, submitted)) {
        touchedFieldsRef.current.clear();
        resetDraft(submitted);
      }
    });
  };

  const handleBack = () => {
    if (!onBack || isSaving) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const isEditing = Boolean(initialValues?.id);
  const problem =
    errors.form ??
    (editFields ? errors.primaryMetric : null) ??
    (Object.values(errors).some(Boolean) ? m.habitsCheckMarked : null);

  return (
    <Screen
      title={
        isNoPermission
          ? m.habitsTitle
          : isEditing
            ? m.habitsEditTrackerTitle
            : m.habitsCreateTrackerTitle
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={initialValues !== null}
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
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          <TextField
            testID="habit-form-name"
            label={m.habitsNameLabel}
            placeholder={m.inputPlaceholderHabitName}
            editable={canEdit}
            value={draft.values.name}
            errorText={errors.name ?? undefined}
            onChangeText={(next) => {
              clearFieldError('name');
              updateField('name', next);
            }}
          />

          <TextArea
            testID="habit-form-description"
            label={m.habitsDescriptionLabel}
            placeholder={m.inputPlaceholderHabitDescription}
            editable={canEdit}
            value={draft.values.description}
            errorText={errors.description ?? undefined}
            onChangeText={(next) => {
              clearFieldError('description');
              updateField('description', next);
            }}
          />

          <Select<HabitComposerMode>
            testID="habit-form-composer"
            label={m.habitsLibraryComposerChip}
            placeholder={m.habitsLibraryComposerChip}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.composerMode}
            options={options.composerOptions}
            onChange={(next) => updateField('composerMode', next)}
          />

          {!editFields && primaryMetricOptions.length > 0 ? (
            <Select<string>
              testID="habit-form-primary-metric"
              label={m.habitsPrimaryMetricLabel}
              placeholder={m.habitsPrimaryMetricRequired}
              closeLabel={m.commonClose}
              disabled={!canEdit}
              value={draft.values.primaryMetricKey}
              options={primaryMetricOptions}
              errorText={errors.primaryMetric ?? undefined}
              onChange={(next) => {
                clearFieldError('primaryMetric');
                updateField('primaryMetricKey', next);
              }}
            />
          ) : null}

          <Select<HabitTrackingMode>
            testID="habit-form-tracking"
            label={m.habitsTrackingModeLabel}
            placeholder={m.habitsTrackingModeLabel}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.trackingMode}
            options={options.trackingOptions}
            onChange={(next) => updateField('trackingMode', next)}
          />

          <Select<HabitAggregation>
            testID="habit-form-aggregation"
            label={m.habitsAggregationLabel}
            placeholder={m.habitsAggregationLabel}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.aggregation}
            options={options.aggregationOptions}
            onChange={(next) => updateField('aggregation', next)}
          />

          <Select<string>
            testID="habit-form-color"
            label={m.habitsAppearanceLabel}
            placeholder={m.financePickColor}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.color}
            options={options.colorOptions}
            onChange={(next) => updateField('color', next)}
          />

          <Select<string>
            testID="habit-form-icon"
            label={m.habitsIconLabel}
            placeholder={m.habitsIconLabel}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.icon}
            options={options.iconOptions}
            onChange={(next) => updateField('icon', next)}
          />

          <Select<HabitTargetPeriod>
            testID="habit-form-period"
            label={m.habitsTargetPeriodLabel}
            placeholder={m.habitsTargetPeriodLabel}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.targetPeriod}
            options={options.periodOptions}
            onChange={(next) => updateField('targetPeriod', next)}
          />

          <Select<HabitTargetOperator>
            testID="habit-form-operator"
            label={m.habitsTargetOperatorLabel}
            placeholder={m.habitsTargetOperatorLabel}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={draft.values.targetOperator}
            options={options.operatorOptions}
            onChange={(next) => updateField('targetOperator', next)}
          />

          <TextField
            testID="habit-form-target"
            label={m.habitsTargetValueLabel}
            placeholder={m.inputPlaceholderTargetValue}
            keyboardType="numbers-and-punctuation"
            editable={canEdit}
            value={draft.values.targetValue}
            errorText={errors.target ?? undefined}
            onChangeText={(next) => {
              clearFieldError('target');
              updateField('targetValue', next);
            }}
          />

          {onPickStartDate ? (
            <DateField
              testID="habit-form-start-date"
              label={m.habitsStartDateLabel}
              placeholder={m.inputPlaceholderDate}
              disabled={!canEdit}
              value={draft.values.startDate}
              onPress={async () => {
                const runIdentity = identityRef.current;
                const picked = await onPickStartDate(draft.values.startDate);
                if (identityRef.current !== runIdentity) return;
                if (typeof picked === 'string' && picked.trim().length > 0) {
                  updateField('startDate', picked.trim());
                }
              }}
            />
          ) : null}

          <TextField
            testID="habit-form-quick-add"
            label={m.habitsQuickAddValuesLabel}
            placeholder={m.habitsQuickAddValuesHint}
            editable={canEdit}
            value={draft.values.quickAddValues}
            errorText={errors.quickAdd ?? undefined}
            onChangeText={(next) => {
              clearFieldError('quickAdd');
              updateField('quickAddValues', next);
            }}
          />

          <TextField
            testID="habit-form-freeze"
            label={m.habitsFreezeAllowanceLabel}
            placeholder={m.inputPlaceholderDays}
            keyboardType="number-pad"
            editable={canEdit}
            value={draft.values.freezeAllowance}
            errorText={errors.freeze ?? undefined}
            onChangeText={(next) => {
              clearFieldError('freeze');
              updateField('freezeAllowance', next);
            }}
          />

          <TextField
            testID="habit-form-recovery"
            label={m.habitsRecoveryWindowLabel}
            placeholder={m.inputPlaceholderDays}
            keyboardType="number-pad"
            editable={canEdit}
            value={draft.values.recoveryWindow}
            errorText={errors.recovery ?? undefined}
            onChangeText={(next) => {
              clearFieldError('recovery');
              updateField('recoveryWindow', next);
            }}
          />

          {editFields ? (
            <HabitCustomFieldsEditor
              scopeKey={scopeKey}
              habitId={initialValues?.id}
              locale={locale}
              canManage={canEdit}
              defaultExpanded={false}
              initialSchema={source.inputSchema}
              initialPrimaryMetricKey={source.primaryMetricKey}
              fieldKeysWithEntries={fieldKeysWithEntries}
              onChange={({ inputSchema, primaryMetricKey }) => {
                clearFieldError('primaryMetric');
                clearFieldError('form');
                updateField('inputSchema', inputSchema);
                updateField('primaryMetricKey', primaryMetricKey);
              }}
            />
          ) : null}

          {isEditing ? (
            <Switch
              testID="habit-form-active"
              label={m.habitsActiveLabel}
              disabled={!canEdit}
              value={draft.values.isActive}
              onValueChange={(next) => updateField('isActive', next)}
            />
          ) : null}

          {/* Next to the button, where the person looks after pressing it. */}
          {problem ? (
            <Banner testID="habit-form-problem" title={problem} tone="error" />
          ) : null}

          {canManage && onSave ? (
            <View style={{ paddingTop: theme.space['2'] }}>
              <Button
                testID="habit-form-save"
                label={m.habitsSaveTrackerAction}
                variant="primary"
                loading={isSaving}
                disabled={isSaving}
                onPress={handleSave}
                fullWidth
              />
            </View>
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen && !isNoPermission}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedFieldsRef.current.clear();
          resetDraft(source);
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="habit-form-discard-dialog"
      />
    </Screen>
  );
}
