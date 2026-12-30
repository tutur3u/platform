import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { HabitFieldType } from '../../logic/habits';
import {
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { HabitCustomFieldCard } from './HabitCustomFieldCard';
import {
  createNextCustomFieldDraft,
  fieldDraftToSchema,
  fieldSchemaToDraft,
  finalizeFieldKey,
  MAX_HABIT_CUSTOM_FIELDS,
  validateCustomFieldDrafts,
} from './habitFieldDrafts';
import type {
  HabitCustomFieldsSavePayload,
  HabitFieldDraft,
  HabitFieldSchemaWithExtras,
} from './partsTypes';

interface CustomFieldsEditorDraft {
  readonly primaryMetricKey: string;
  readonly fields: readonly HabitFieldDraft[];
}

const EMPTY_DRAFT: CustomFieldsEditorDraft = {
  primaryMetricKey: '',
  fields: [],
};

export interface HabitCustomFieldsEditorProps {
  /** Account and workspace scope key; changing it drops drafts, dialogs, and errors. */
  scopeKey: string;
  /** Owning habit id (null/undefined for a new habit); changing it resets state. */
  habitId?: string | null;
  /** Selected template id when creating a new habit; changing it resets the draft to the new template. */
  templateId?: string | null;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  initialSchema: readonly HabitFieldSchemaWithExtras[];
  initialPrimaryMetricKey: string;
  /** Whether the field cards start expanded (Flutter expands on edit or custom template). */
  defaultExpanded?: boolean;
  /** Keys of existing fields that already have logged entries on the server. */
  fieldKeysWithEntries?: readonly string[];
  /** Preserved unknown fields from the enclosing record, carried through on save. */
  preservedFields?: Readonly<Record<string, unknown>>;
  canManage?: boolean;
  standalone?: boolean;
  onChange?: (next: HabitCustomFieldsSavePayload) => void;
  onSave?: (payload: HabitCustomFieldsSavePayload) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  testID?: string;
}

function draftsEqual(
  a: CustomFieldsEditorDraft,
  b: CustomFieldsEditorDraft
): boolean {
  if (a.primaryMetricKey !== b.primaryMetricKey) return false;
  if (a.fields.length !== b.fields.length) return false;
  for (let i = 0; i < a.fields.length; i += 1) {
    const left = a.fields[i];
    const right = b.fields[i];
    if (!left || !right) return false;
    if (
      left.label !== right.label ||
      left.key !== right.key ||
      left.type !== right.type ||
      left.unit !== right.unit ||
      left.required !== right.required ||
      left.optionsText !== right.optionsText
    ) {
      return false;
    }
  }
  return true;
}

function mergeUntouchedCustomFieldsDraft(
  current: CustomFieldsEditorDraft,
  incoming: CustomFieldsEditorDraft,
  touched: ReadonlySet<string>
): CustomFieldsEditorDraft {
  const nextPrimary = touched.has('primaryMetricKey')
    ? current.primaryMetricKey
    : incoming.primaryMetricKey;

  if (touched.has('fieldsStructure')) {
    return { primaryMetricKey: nextPrimary, fields: current.fields };
  }

  const byKey = new Map<string, HabitFieldDraft>();
  for (const existing of current.fields) {
    byKey.set(existing.originalKey ?? existing.id, existing);
  }

  const mergedFields = incoming.fields.map((incField) => {
    const token = incField.originalKey ?? incField.id;
    const prev = byKey.get(token);
    if (!prev) return incField;
    return {
      ...incField,
      label: touched.has(`${token}:label`) ? prev.label : incField.label,
      key: touched.has(`${token}:key`) ? prev.key : incField.key,
      manualKey: touched.has(`${token}:key`)
        ? prev.manualKey
        : incField.manualKey,
      type: touched.has(`${token}:type`) ? prev.type : incField.type,
      unit: touched.has(`${token}:unit`) ? prev.unit : incField.unit,
      required: touched.has(`${token}:required`)
        ? prev.required
        : incField.required,
      optionsText: touched.has(`${token}:optionsText`)
        ? prev.optionsText
        : incField.optionsText,
    };
  });

  return { primaryMetricKey: nextPrimary, fields: mergedFields };
}

export function HabitCustomFieldsEditor({
  scopeKey,
  habitId = null,
  templateId = null,
  status = 'ready',
  offline = false,
  errorBanner,
  locale = 'en',
  initialSchema,
  initialPrimaryMetricKey,
  defaultExpanded,
  fieldKeysWithEntries = [],
  preservedFields,
  canManage = false,
  standalone = false,
  onChange,
  onSave,
  onBack,
  onRetry,
  errorDescription,
  testID = 'habit-custom-fields-editor',
}: HabitCustomFieldsEditorProps) {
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
  const isReady = status === 'ready' || (offline && initialSchema.length > 0);
  const identity = `${scopeKey}::${effectiveHabitId ?? 'new-habit'}::${templateId ?? ''}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const lastSaveIdentityRef = useRef(identity);

  const source = useMemo<CustomFieldsEditorDraft>(() => {
    const fields = initialSchema.map((schema, index) =>
      // The entries of a saved habit are stored under its field keys.
      fieldSchemaToDraft(schema, index, effectiveHabitId !== null)
    );
    const primaryMetricKey =
      initialPrimaryMetricKey.trim().length > 0
        ? initialPrimaryMetricKey
        : (fields[0]?.key ?? '');
    return { primaryMetricKey, fields };
  }, [effectiveHabitId, initialPrimaryMetricKey, initialSchema]);

  const draft = useHydratedDraft<CustomFieldsEditorDraft>({
    source,
    ready: isReady,
    identity,
    isEqual: draftsEqual,
  });
  const { reset: resetDraft, setValues: setDraftValues } = draft;
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;
  const touchedKeysRef = useRef<Set<string>>(new Set());
  const lastReadySourceRef = useRef<CustomFieldsEditorDraft>(source);
  const prevSourceRef = useRef({ identity, source });

  const resolvedDefaultExpanded = defaultExpanded ?? Boolean(effectiveHabitId);
  const [expanded, setExpanded] = useState(resolvedDefaultExpanded);
  const [removingIndex, setRemovingIndex] = useState<number | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{
    index?: number;
    target?: 'label' | 'key' | 'options' | 'primary';
    message: string;
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const entryFieldKeySet = useMemo(
    () => new Set(fieldKeysWithEntries.map((k) => k.trim()).filter(Boolean)),
    [fieldKeysWithEntries]
  );

  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const isDirty = !draftsEqual(draft.values, lastReadySourceRef.current);

  useEffect(() => {
    touchedKeysRef.current.clear();
    setExpanded(resolvedDefaultExpanded);
    setRemovingIndex(null);
    setConfirmDiscardOpen(false);
    setValidationError(null);
    setFieldError(null);
    setSaveError(null);
    if (isReadyRef.current) {
      lastReadySourceRef.current = sourceRef.current;
      resetDraft(sourceRef.current);
    } else {
      lastReadySourceRef.current = EMPTY_DRAFT;
      resetDraft(EMPTY_DRAFT);
    }
  }, [identity, resetDraft, resolvedDefaultExpanded]);

  useEffect(() => {
    if (!isReady) return;
    const prev = prevSourceRef.current;
    prevSourceRef.current = { identity, source };
    if (prev.identity !== identity) {
      lastReadySourceRef.current = source;
      return;
    }
    if (draftsEqual(prev.source, source)) return;
    lastReadySourceRef.current = source;
    if (touchedKeysRef.current.size === 0) {
      resetDraft(source);
    } else {
      setDraftValues((current) =>
        mergeUntouchedCustomFieldsDraft(current, source, touchedKeysRef.current)
      );
    }
  }, [identity, isReady, resetDraft, setDraftValues, source]);

  useEffect(() => {
    if (!canManage || isNoPermission) {
      setRemovingIndex(null);
    }
  }, [canManage, isNoPermission]);

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (removingIndex !== null) {
          setRemovingIndex(null);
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
  }, [confirmDiscardOpen, isDirty, onBack, removingIndex]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (lastSaveIdentityRef.current !== identityRef.current) return;
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.commonSomethingWentWrong;
      setSaveError(message);
    },
  });

  const fieldTypeOptions = useMemo<readonly SelectOption<HabitFieldType>[]>(
    () => [
      { value: 'boolean', label: m.habitsFieldTypeBoolean },
      { value: 'number', label: m.habitsFieldTypeNumber },
      { value: 'duration', label: m.habitsFieldTypeDuration },
      { value: 'text', label: m.habitsFieldTypeText },
      { value: 'select', label: m.habitsFieldTypeSelect },
    ],
    [m]
  );

  const primaryMetricOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      draft.values.fields.map((field) => {
        const value = finalizeFieldKey(field.key) || field.id;
        const label =
          field.label.trim().length > 0
            ? field.label.trim()
            : finalizeFieldKey(field.key) || field.id;
        return { value, label };
      }),
    [draft.values.fields]
  );

  const applyDraftUpdate = (
    updater: (current: CustomFieldsEditorDraft) => CustomFieldsEditorDraft
  ) => {
    setValidationError(null);
    setFieldError(null);
    setSaveError(null);
    const next = updater(latestRef.current);
    latestRef.current = next;
    setDraftValues(next);
    if (onChange) {
      onChange({
        primaryMetricKey: finalizeFieldKey(next.primaryMetricKey),
        inputSchema: next.fields.map(fieldDraftToSchema),
        ...(preservedFields ? { preservedFields } : {}),
      });
    }
  };

  const updateFieldAt = (
    index: number,
    updater: (field: HabitFieldDraft) => HabitFieldDraft
  ) => {
    applyDraftUpdate((current) => {
      const target = current.fields[index];
      if (!target) return current;
      const updated = updater(target);
      const token = target.originalKey ?? target.id;
      if (updated.label !== target.label)
        touchedKeysRef.current.add(`${token}:label`);
      if (updated.key !== target.key)
        touchedKeysRef.current.add(`${token}:key`);
      if (updated.type !== target.type)
        touchedKeysRef.current.add(`${token}:type`);
      if (updated.unit !== target.unit)
        touchedKeysRef.current.add(`${token}:unit`);
      if (updated.required !== target.required)
        touchedKeysRef.current.add(`${token}:required`);
      if (updated.optionsText !== target.optionsText)
        touchedKeysRef.current.add(`${token}:optionsText`);
      const nextFields = current.fields.map((item, idx) =>
        idx === index ? updated : item
      );
      const oldFinalKey = finalizeFieldKey(target.key);
      const newFinalKey = finalizeFieldKey(updated.key);
      const currentPrimaryFinal = finalizeFieldKey(current.primaryMetricKey);
      let nextPrimary = current.primaryMetricKey;
      if (currentPrimaryFinal === oldFinalKey && newFinalKey.length > 0) {
        nextPrimary = newFinalKey;
      } else if (
        !nextFields.some((f) => finalizeFieldKey(f.key) === currentPrimaryFinal)
      ) {
        nextPrimary = newFinalKey || finalizeFieldKey(nextFields[0]?.key ?? '');
      }
      return { primaryMetricKey: nextPrimary, fields: nextFields };
    });
  };

  const performRemoveField = (index: number) => {
    touchedKeysRef.current.add('fieldsStructure');
    applyDraftUpdate((current) => {
      if (current.fields.length <= 1) return current;
      const removed = current.fields[index];
      const nextFields = current.fields.filter((_, idx) => idx !== index);
      const removedKey = removed ? finalizeFieldKey(removed.key) : '';
      const nextPrimary =
        finalizeFieldKey(current.primaryMetricKey) === removedKey
          ? finalizeFieldKey(nextFields[0]?.key ?? '')
          : current.primaryMetricKey;
      return { primaryMetricKey: nextPrimary, fields: nextFields };
    });
  };

  const fieldHasExistingEntries = (field: HabitFieldDraft): boolean => {
    if (field.originalKey && entryFieldKeySet.has(field.originalKey)) {
      return true;
    }
    const finalKey = finalizeFieldKey(field.key);
    return finalKey.length > 0 && entryFieldKeySet.has(finalKey);
  };

  const handleRequestRemoveField = (index: number) => {
    if (!canManage || draft.values.fields.length <= 1) return;
    const field = draft.values.fields[index];
    if (!field) return;
    if (fieldHasExistingEntries(field)) {
      setRemovingIndex(index);
      return;
    }
    performRemoveField(index);
  };

  const handleAddField = () => {
    if (!canManage || draft.values.fields.length >= MAX_HABIT_CUSTOM_FIELDS) {
      return;
    }
    touchedKeysRef.current.add('fieldsStructure');
    applyDraftUpdate((current) => {
      const nextField = createNextCustomFieldDraft(current.fields, m);
      const nextFields = [...current.fields, nextField];
      const nextPrimary =
        current.primaryMetricKey.trim().length > 0
          ? current.primaryMetricKey
          : nextField.key;
      return { primaryMetricKey: nextPrimary, fields: nextFields };
    });
  };

  const handleSave = () => {
    if (!canManage || !onSave || !isReady) return;
    const submitted = latestRef.current;
    const validation = validateCustomFieldDrafts(
      submitted.fields,
      submitted.primaryMetricKey,
      m
    );
    if (!validation.ok) {
      setValidationError(validation.errorMessage);
      setFieldError({
        index: validation.fieldIndex,
        target: validation.fieldErrorTarget,
        message: validation.errorMessage,
      });
      return;
    }

    setValidationError(null);
    setFieldError(null);
    setSaveError(null);
    const runIdentity = identityRef.current;
    lastSaveIdentityRef.current = runIdentity;

    const payload: HabitCustomFieldsSavePayload = {
      primaryMetricKey: finalizeFieldKey(submitted.primaryMetricKey),
      inputSchema: validation.schemas,
      ...(preservedFields ? { preservedFields } : {}),
    };

    saveLock.run(async () => {
      await onSave(payload);
      if (identityRef.current !== runIdentity) return;
      if (draftsEqual(latestRef.current, submitted)) {
        touchedKeysRef.current.clear();
        lastReadySourceRef.current = submitted;
        resetDraft(submitted);
      }
    });
  };

  const handleBack = () => {
    if (!onBack) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const removingField =
    removingIndex !== null
      ? (draft.values.fields[removingIndex] ?? null)
      : null;

  const editorBody = (
    <View testID={testID} style={{ gap: theme.space['3'] }}>
      {saveError ? (
        <Banner
          testID={`${testID}-save-error`}
          title={saveError}
          tone="error"
        />
      ) : null}
      {validationError ? (
        <Banner
          testID={`${testID}-validation-error`}
          title={validationError}
          tone="error"
        />
      ) : null}

      <Section
        title={m.habitsFieldsTitle}
        description={m.habitsPrimaryMetricLabel}
        grouped={false}
        trailing={
          <Button
            testID={`${testID}-toggle`}
            label={expanded ? m.commonShowLess : m.commonShowMore}
            variant="outline"
            size="sm"
            onPress={() => setExpanded((prev) => !prev)}
          />
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          {primaryMetricOptions.length > 0 ? (
            <Select<string>
              testID={`${testID}-primary-metric`}
              label={m.habitsPrimaryMetricLabel}
              placeholder={m.habitsPrimaryMetricRequired}
              closeLabel={m.commonClose}
              disabled={!canManage}
              value={finalizeFieldKey(draft.values.primaryMetricKey) || null}
              options={primaryMetricOptions}
              errorText={
                fieldError?.target === 'primary'
                  ? fieldError.message
                  : undefined
              }
              onChange={(next) => {
                touchedKeysRef.current.add('primaryMetricKey');
                applyDraftUpdate((current) => ({
                  ...current,
                  primaryMetricKey: next,
                }));
              }}
            />
          ) : null}

          {expanded ? (
            <View style={{ gap: theme.space['3'] }}>
              {draft.values.fields.map((field, index) => (
                <HabitCustomFieldCard
                  key={field.id}
                  field={field}
                  index={index}
                  canManage={canManage}
                  canRemove={canManage && draft.values.fields.length > 1}
                  hasExistingEntries={fieldHasExistingEntries(field)}
                  keepsKey={effectiveHabitId !== null && !!field.originalKey}
                  fieldTypeOptions={fieldTypeOptions}
                  fieldError={fieldError?.index === index ? fieldError : null}
                  messages={m}
                  testIDPrefix={testID}
                  onUpdate={(updater) => updateFieldAt(index, updater)}
                  onRequestRemove={() => handleRequestRemoveField(index)}
                />
              ))}

              {canManage ? (
                <Button
                  testID={`${testID}-add`}
                  label={m.habitsAddField}
                  variant="outline"
                  disabled={
                    draft.values.fields.length >= MAX_HABIT_CUSTOM_FIELDS
                  }
                  onPress={handleAddField}
                  fullWidth
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </Section>

      {canManage && onSave ? (
        <Button
          testID={`${testID}-save`}
          label={m.habitsSaveTrackerAction}
          variant="primary"
          loading={saveLock.isLocked}
          disabled={saveLock.isLocked}
          onPress={handleSave}
          fullWidth
        />
      ) : null}

      <Dialog
        testID="habit-remove-field-dialog"
        visible={removingField !== null && !isNoPermission && canManage}
        title={m.habitsRemoveFieldTitle}
        description={
          removingField
            ? formatMessage(m.habitsRemoveFieldWithEntriesMessage, {
                field:
                  removingField.label.trim() ||
                  finalizeFieldKey(removingField.key) ||
                  removingField.id,
              })
            : undefined
        }
        confirmLabel={m.habitsRemoveFieldAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          if (removingIndex !== null) {
            performRemoveField(removingIndex);
          }
          setRemovingIndex(null);
        }}
        onCancel={() => setRemovingIndex(null)}
      />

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

  const gatedContent = (
    <ScreenStateGate
      status={status}
      offline={offline}
      hasSavedContent={initialSchema.length > 0}
      errorBanner={errorBanner}
      onRetry={onRetry}
      labels={{
        loading: m.commonLoading,
        emptyTitle: m.habitsFieldsRequired,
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
          }}
        >
          {editorBody}
        </ScrollView>
      ) : (
        editorBody
      )}
    </ScreenStateGate>
  );

  if (!standalone) {
    return gatedContent;
  }

  return (
    <Screen
      title={isNoPermission ? m.habitsTitle : m.habitsFieldsTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      {gatedContent}
    </Screen>
  );
}
