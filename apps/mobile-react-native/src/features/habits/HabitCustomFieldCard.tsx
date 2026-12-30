import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, type Messages } from '../../l10n';
import type { HabitFieldType } from '../../logic/habits';
import {
  Banner,
  Card,
  IconButton,
  Select,
  Switch,
  Text,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  applyFieldKeyChange,
  applyFieldLabelChange,
  applyFieldTypeChange,
  getFieldChangeWarnings,
} from './habitFieldDrafts';
import type { HabitFieldDraft } from './partsTypes';

export interface HabitCustomFieldCardProps {
  field: HabitFieldDraft;
  index: number;
  canManage: boolean;
  canRemove: boolean;
  hasExistingEntries: boolean;
  /** True where entries may be stored under the key. */
  keepsKey?: boolean;
  /** True where the habit counts the numbers stored for the field. */
  keepsType?: boolean;
  /** False where the entry form leaves the field out. */
  canRequire?: boolean;
  /** A key made from the field's name differs from these. */
  otherKeys?: readonly string[];
  fieldTypeOptions: readonly SelectOption<HabitFieldType>[];
  fieldError?: {
    readonly target?: 'label' | 'key' | 'options' | 'primary';
    readonly message: string;
  } | null;
  messages: Messages;
  testIDPrefix: string;
  onUpdate: (updater: (field: HabitFieldDraft) => HabitFieldDraft) => void;
  onRequestRemove: () => void;
}

export function HabitCustomFieldCard({
  field,
  index,
  canManage,
  canRemove,
  hasExistingEntries,
  keepsKey = false,
  keepsType = false,
  canRequire = true,
  otherKeys = [],
  fieldTypeOptions,
  fieldError,
  messages: m,
  testIDPrefix,
  onUpdate,
  onRequestRemove,
}: HabitCustomFieldCardProps) {
  const theme = useTheme();
  const warnings = getFieldChangeWarnings(field, hasExistingEntries, m);
  const cardTitle = formatMessage(m.habitsFieldCardTitle, {
    count: index + 1,
  });

  return (
    <Card testID={`${testIDPrefix}-card-${index}`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={styles.cardHeader}>
          <Text variant="ui" style={styles.flex}>
            {cardTitle}
          </Text>
          {canRemove ? (
            <IconButton
              testID={`${testIDPrefix}-remove-${index}`}
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${m.habitsRemoveFieldAction} ${field.label || cardTitle}`}
              onPress={onRequestRemove}
            />
          ) : null}
        </View>

        <TextField
          testID={`${testIDPrefix}-label-${index}`}
          label={m.habitsFieldLabel}
          placeholder={m.inputPlaceholderFieldLabel}
          editable={canManage}
          value={field.label}
          errorText={
            fieldError?.target === 'label' ? fieldError.message : undefined
          }
          onChangeText={(next) =>
            onUpdate((item) => applyFieldLabelChange(item, next, otherKeys))
          }
        />

        <Select<HabitFieldType>
          testID={`${testIDPrefix}-type-${index}`}
          label={m.habitsFieldType}
          placeholder={m.habitsFieldTypePlaceholder}
          closeLabel={m.commonClose}
          disabled={!canManage || keepsType}
          value={field.type}
          options={fieldTypeOptions}
          onChange={(next) =>
            onUpdate((item) => applyFieldTypeChange(item, next))
          }
        />

        {warnings.map((warning, warningIdx) => (
          <Banner
            key={`${field.id}-warn-${warningIdx}`}
            testID={`${testIDPrefix}-type-warning-${index}-${warningIdx}`}
            title={warning}
            tone="warning"
          />
        ))}

        <TextField
          testID={`${testIDPrefix}-key-${index}`}
          label={m.habitsFieldKey}
          placeholder={m.inputPlaceholderFieldKey}
          autoCapitalize="none"
          autoCorrect={false}
          editable={canManage && !keepsKey}
          value={field.key}
          errorText={
            fieldError?.target === 'key' ? fieldError.message : undefined
          }
          onChangeText={(next) =>
            onUpdate((item) => applyFieldKeyChange(item, next))
          }
        />

        <TextField
          testID={`${testIDPrefix}-unit-${index}`}
          label={m.habitsFieldUnit}
          placeholder={m.inputPlaceholderFieldUnit}
          editable={canManage}
          value={field.unit}
          onChangeText={(next) => onUpdate((item) => ({ ...item, unit: next }))}
        />

        <TextField
          testID={`${testIDPrefix}-options-${index}`}
          label={m.habitsFieldOptions}
          placeholder={m.habitsFieldOptionsHint}
          editable={canManage && field.type === 'select'}
          value={field.optionsText}
          errorText={
            fieldError?.target === 'options' ? fieldError.message : undefined
          }
          onChangeText={(next) =>
            onUpdate((item) => ({ ...item, optionsText: next }))
          }
        />

        <Switch
          testID={`${testIDPrefix}-required-${index}`}
          label={m.habitsFieldRequired}
          disabled={!canManage || (!canRequire && !field.required)}
          value={field.required}
          onValueChange={(next) =>
            onUpdate((item) => ({ ...item, required: next }))
          }
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  flex: {
    flex: 1,
  },
});
