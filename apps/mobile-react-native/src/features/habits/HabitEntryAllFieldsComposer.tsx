import React from 'react';
import { View } from 'react-native';
import { formatMessage, type Messages } from '../../l10n';
import type {
  HabitEntryValue,
  HabitFieldSchema,
  HabitTracker,
} from '../../logic/habits';
import {
  Banner,
  Card,
  Select,
  Switch,
  Text,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import type { HabitEntryDraft } from './entryTypes';
import { getVisibleEntryFields } from './habitEntryModel';
import {
  HabitMeasurementComposer,
  HabitQuickCheckComposer,
  HabitQuickIncrementComposer,
  labelWithUnit,
} from './HabitEntrySimpleComposers';
import { resolvePrimaryMetricForPreview } from './habitTemplates';

interface SchemaFieldControlProps {
  field: HabitFieldSchema;
  draft: HabitEntryDraft;
  errorText?: string;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  testIDPrefix: string;
  onChangeFieldText: (fieldKey: string, next: string) => void;
  onChangeBooleanField: (fieldKey: string, next: boolean) => void;
  onChangeSelectField: (fieldKey: string, next: string) => void;
}

function SchemaFieldControl({
  field,
  draft,
  errorText,
  canManage,
  disabled,
  messages: m,
  testIDPrefix,
  onChangeFieldText,
  onChangeBooleanField,
  onChangeSelectField,
}: SchemaFieldControlProps) {
  const isDisabled = !canManage || disabled;

  switch (field.type) {
    case 'boolean':
      return (
        <Switch
          testID={`${testIDPrefix}-field-${field.key}`}
          label={field.label}
          value={draft.booleanFields[field.key] === true}
          disabled={isDisabled}
          onValueChange={(next) => onChangeBooleanField(field.key, next)}
        />
      );
    case 'select': {
      const options: readonly SelectOption<string>[] = field.options.map(
        (opt) => ({ value: opt.value, label: opt.label })
      );
      return (
        <Select
          testID={`${testIDPrefix}-field-${field.key}`}
          label={field.label}
          placeholder={m.habitsEntrySelectPlaceholder}
          closeLabel={m.commonClose}
          value={draft.selectFields[field.key] ?? null}
          options={options}
          disabled={isDisabled}
          errorText={errorText}
          onChange={(next) => onChangeSelectField(field.key, next)}
        />
      );
    }
    case 'duration':
      return (
        <TextField
          testID={`${testIDPrefix}-field-${field.key}`}
          label={labelWithUnit(field.label, field.unit)}
          placeholder={m.habitsEntryDurationPlaceholder}
          value={draft.fieldTexts[field.key] ?? ''}
          onChangeText={(next) => onChangeFieldText(field.key, next)}
          keyboardType="numbers-and-punctuation"
          editable={!isDisabled}
          errorText={errorText}
        />
      );
    case 'number':
      return (
        <TextField
          testID={`${testIDPrefix}-field-${field.key}`}
          label={labelWithUnit(field.label, field.unit)}
          placeholder={m.habitsEntryValuePlaceholder}
          value={draft.fieldTexts[field.key] ?? ''}
          onChangeText={(next) => onChangeFieldText(field.key, next)}
          keyboardType="numbers-and-punctuation"
          editable={!isDisabled}
          errorText={errorText}
        />
      );
    case 'text':
      return (
        <TextField
          testID={`${testIDPrefix}-field-${field.key}`}
          label={field.label}
          placeholder={formatMessage(m.habitsEntryTextPlaceholder, {
            field: field.label,
          })}
          value={draft.fieldTexts[field.key] ?? ''}
          onChangeText={(next) => onChangeFieldText(field.key, next)}
          editable={!isDisabled}
          errorText={errorText}
        />
      );
  }
}

export interface HabitAllFieldsComposerProps {
  tracker: HabitTracker;
  fields: readonly HabitFieldSchema[];
  draft: HabitEntryDraft;
  fieldErrors: Readonly<Record<string, string>>;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  title?: string;
  description?: string;
  onChangeFieldText: (fieldKey: string, next: string) => void;
  onChangeBooleanField: (fieldKey: string, next: boolean) => void;
  onChangeSelectField: (fieldKey: string, next: string) => void;
  testIDPrefix: string;
}

/**
 * Renders all schema fields for `advanced_custom` trackers (and any additional
 * required schema fields on non-advanced trackers): boolean, number, duration, text, select.
 */
export function HabitAllFieldsComposer({
  tracker,
  fields,
  draft,
  fieldErrors,
  canManage,
  disabled,
  messages: m,
  title,
  description,
  onChangeFieldText,
  onChangeBooleanField,
  onChangeSelectField,
  testIDPrefix,
}: HabitAllFieldsComposerProps) {
  const theme = useTheme();
  const fallbackPrimary = resolvePrimaryMetricForPreview(tracker);

  return (
    <Card testID={`${testIDPrefix}-all-fields`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={{ gap: theme.space['1'] }}>
          <Text variant="heading">
            {title ?? m.habitsAdvancedComposerTitle}
          </Text>
          {description !== undefined ? (
            description.length > 0 ? (
              <Text variant="body-sm" tone="muted">
                {description}
              </Text>
            ) : null
          ) : (
            <Text variant="body-sm" tone="muted">
              {m.habitsAdvancedComposerDescription}
            </Text>
          )}
        </View>

        {fields.length > 0 ? (
          fields.map((field) => (
            <SchemaFieldControl
              key={field.key}
              field={field}
              draft={draft}
              errorText={fieldErrors[field.key]}
              canManage={canManage}
              disabled={disabled}
              messages={m}
              testIDPrefix={testIDPrefix}
              onChangeFieldText={onChangeFieldText}
              onChangeBooleanField={onChangeBooleanField}
              onChangeSelectField={onChangeSelectField}
            />
          ))
        ) : (
          <TextField
            testID={`${testIDPrefix}-primary-input`}
            label={labelWithUnit(
              fallbackPrimary?.label || m.habitsNameLabel,
              fallbackPrimary?.unit ?? tracker.composerConfig.unit
            )}
            placeholder={m.habitsEntryValuePlaceholder}
            value={draft.fieldTexts[tracker.primaryMetricKey] ?? ''}
            onChangeText={(next) =>
              onChangeFieldText(tracker.primaryMetricKey, next)
            }
            keyboardType="numbers-and-punctuation"
            editable={canManage && !disabled}
            errorText={fieldErrors[tracker.primaryMetricKey]}
          />
        )}
      </View>
    </Card>
  );
}

export interface HabitEntryComposerSwitchProps {
  tracker: HabitTracker;
  draft: HabitEntryDraft;
  latestValue?: HabitEntryValue | null;
  fieldErrors: Readonly<Record<string, string>>;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  onCheckToggle: (next: boolean) => void;
  onQuickIncrement: (amount: number) => void;
  onChangeFieldText: (fieldKey: string, next: string) => void;
  onChangeBooleanField: (fieldKey: string, next: boolean) => void;
  onChangeSelectField: (fieldKey: string, next: string) => void;
  testIDPrefix: string;
}

/** Dispatches the active non-workout composer for `HabitEntrySheet`. */
export function HabitEntryComposerSwitch({
  tracker,
  draft,
  latestValue,
  fieldErrors,
  canManage,
  disabled,
  messages: m,
  onCheckToggle,
  onQuickIncrement,
  onChangeFieldText,
  onChangeBooleanField,
  onChangeSelectField,
  testIDPrefix,
}: HabitEntryComposerSwitchProps) {
  const theme = useTheme();

  if (tracker.composerMode === 'workout_session') {
    return (
      <Banner
        testID={`${testIDPrefix}-workout-unsupported`}
        tone="info"
        title={m.habitsEntryWorkoutUnsupported}
      />
    );
  }

  const visibleFields = getVisibleEntryFields(tracker);
  const extraRequiredFields = visibleFields.filter(
    (field) => field.key !== tracker.primaryMetricKey
  );

  const extraRequiredBlock =
    tracker.composerMode !== 'advanced_custom' &&
    extraRequiredFields.length > 0 ? (
      <HabitAllFieldsComposer
        tracker={tracker}
        fields={extraRequiredFields}
        draft={draft}
        fieldErrors={fieldErrors}
        canManage={canManage}
        disabled={disabled}
        messages={m}
        title={m.habitsFieldsTitle}
        description=""
        onChangeFieldText={onChangeFieldText}
        onChangeBooleanField={onChangeBooleanField}
        onChangeSelectField={onChangeSelectField}
        testIDPrefix={`${testIDPrefix}-extra`}
      />
    ) : null;

  switch (tracker.composerMode) {
    case 'quick_check':
      return (
        <View style={{ gap: theme.space['3'] }}>
          <HabitQuickCheckComposer
            value={draft.checkValue}
            canManage={canManage}
            disabled={disabled}
            messages={m}
            onChange={onCheckToggle}
            testIDPrefix={testIDPrefix}
          />
          {extraRequiredBlock}
        </View>
      );
    case 'quick_increment':
      return (
        <View style={{ gap: theme.space['3'] }}>
          <HabitQuickIncrementComposer
            tracker={tracker}
            valueText={draft.fieldTexts[tracker.primaryMetricKey] ?? ''}
            latestValue={latestValue}
            errorText={fieldErrors[tracker.primaryMetricKey]}
            canManage={canManage}
            disabled={disabled}
            messages={m}
            onChangeText={(next) =>
              onChangeFieldText(tracker.primaryMetricKey, next)
            }
            onIncrement={onQuickIncrement}
            testIDPrefix={testIDPrefix}
          />
          {extraRequiredBlock}
        </View>
      );
    case 'measurement':
      return (
        <View style={{ gap: theme.space['3'] }}>
          <HabitMeasurementComposer
            tracker={tracker}
            valueText={draft.fieldTexts[tracker.primaryMetricKey] ?? ''}
            latestValue={latestValue}
            errorText={fieldErrors[tracker.primaryMetricKey]}
            canManage={canManage}
            disabled={disabled}
            messages={m}
            onChangeText={(next) =>
              onChangeFieldText(tracker.primaryMetricKey, next)
            }
            testIDPrefix={testIDPrefix}
          />
          {extraRequiredBlock}
        </View>
      );
    case 'advanced_custom':
      return (
        <HabitAllFieldsComposer
          tracker={tracker}
          fields={visibleFields}
          draft={draft}
          fieldErrors={fieldErrors}
          canManage={canManage}
          disabled={disabled}
          messages={m}
          onChangeFieldText={onChangeFieldText}
          onChangeBooleanField={onChangeBooleanField}
          onChangeSelectField={onChangeSelectField}
          testIDPrefix={testIDPrefix}
        />
      );
  }
}
