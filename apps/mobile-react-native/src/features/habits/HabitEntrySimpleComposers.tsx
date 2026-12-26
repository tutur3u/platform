import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, type Messages } from '../../l10n';
import type { HabitEntryValue, HabitTracker } from '../../logic/habits';
import { Button, Card, Text, TextField, useTheme } from '../../ui';
import {
  formatHabitCompactNumber,
  formatHabitFieldValue,
  resolvePrimaryMetricForPreview,
} from './habitTemplates';

export function labelWithUnit(
  label: string,
  unit: string | null | undefined
): string {
  const cleanUnit = unit?.trim();
  return cleanUnit ? `${label} (${cleanUnit})` : label;
}

export interface HabitQuickCheckComposerProps {
  value: boolean;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  onChange: (next: boolean) => void;
  testIDPrefix: string;
}

/** Matches `_QuickCheckComposer` in `habit_tracker_entry_sheet.dart`. */
export function HabitQuickCheckComposer({
  value,
  canManage,
  disabled,
  messages: m,
  onChange,
  testIDPrefix,
}: HabitQuickCheckComposerProps) {
  const theme = useTheme();
  const isDisabled = !canManage || disabled;

  return (
    <Card testID={`${testIDPrefix}-quick-check`}>
      <View style={{ gap: theme.space['2'] }}>
        <Text variant="heading">{m.habitsQuickCheckTitle}</Text>
        <Text variant="body-sm" tone="muted">
          {m.habitsQuickCheckDescription}
        </Text>
        <View style={{ marginTop: theme.space['2'] }}>
          <Button
            testID={`${testIDPrefix}-check-toggle`}
            label={value ? m.habitsMarkedDone : m.habitsMarkDone}
            icon={value ? 'checkmark-circle' : 'ellipse-outline'}
            variant={value ? 'primary' : 'outline'}
            disabled={isDisabled}
            onPress={() => onChange(!value)}
            fullWidth
          />
        </View>
      </View>
    </Card>
  );
}

export interface HabitQuickIncrementComposerProps {
  tracker: HabitTracker;
  valueText: string;
  latestValue?: HabitEntryValue | null;
  errorText?: string;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  onChangeText: (next: string) => void;
  onIncrement: (amount: number) => void;
  testIDPrefix: string;
}

/** Matches `_QuickIncrementComposer` in `habit_tracker_entry_sheet.dart`. */
export function HabitQuickIncrementComposer({
  tracker,
  valueText,
  latestValue,
  errorText,
  canManage,
  disabled,
  messages: m,
  onChangeText,
  onIncrement,
  testIDPrefix,
}: HabitQuickIncrementComposerProps) {
  const theme = useTheme();
  const primaryField = resolvePrimaryMetricForPreview(tracker);
  const unit = primaryField?.unit ?? tracker.composerConfig.unit;
  const increments =
    tracker.composerConfig.suggestedIncrements.length > 0
      ? tracker.composerConfig.suggestedIncrements
      : tracker.quickAddValues;

  const subtitle =
    latestValue === null || latestValue === undefined
      ? m.habitsQuickIncrementDescription
      : formatMessage(m.habitsLatestValueLabel, {
          value: formatHabitFieldValue(primaryField, latestValue, m),
        });

  return (
    <Card testID={`${testIDPrefix}-quick-increment`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={{ gap: theme.space['1'] }}>
          <Text variant="heading">{m.habitsQuickIncrementTitle}</Text>
          <Text variant="body-sm" tone="muted">
            {subtitle}
          </Text>
        </View>

        <TextField
          testID={`${testIDPrefix}-primary-input`}
          label={labelWithUnit(m.habitsTodayTotalHint, unit)}
          placeholder={m.habitsTodayTotalHint}
          value={valueText}
          onChangeText={onChangeText}
          keyboardType="numbers-and-punctuation"
          editable={canManage && !disabled}
          errorText={errorText}
        />

        {increments.length > 0 ? (
          <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
            {increments.map((amount, index) => (
              <Button
                key={`inc-${index}-${amount}`}
                testID={`${testIDPrefix}-increment-${index}`}
                label={`+${formatHabitCompactNumber(amount)}`}
                variant="outline"
                size="sm"
                disabled={!canManage || disabled}
                onPress={() => onIncrement(amount)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

export interface HabitMeasurementComposerProps {
  tracker: HabitTracker;
  valueText: string;
  latestValue?: HabitEntryValue | null;
  errorText?: string;
  canManage: boolean;
  disabled: boolean;
  messages: Messages;
  onChangeText: (next: string) => void;
  testIDPrefix: string;
}

/** Matches `_MeasurementComposer` in `habit_tracker_entry_sheet.dart`. */
export function HabitMeasurementComposer({
  tracker,
  valueText,
  latestValue,
  errorText,
  canManage,
  disabled,
  messages: m,
  onChangeText,
  testIDPrefix,
}: HabitMeasurementComposerProps) {
  const theme = useTheme();
  const primaryField = resolvePrimaryMetricForPreview(tracker);
  const unit =
    tracker.composerConfig.unit ??
    primaryField?.unit ??
    tracker.composerConfig.defaultWeightUnit;

  const subtitle =
    latestValue === null || latestValue === undefined
      ? m.habitsMeasurementDescription
      : formatMessage(m.habitsLatestValueLabel, {
          value: formatHabitFieldValue(primaryField, latestValue, m),
        });

  return (
    <Card testID={`${testIDPrefix}-measurement`}>
      <View style={{ gap: theme.space['3'] }}>
        <View style={{ gap: theme.space['1'] }}>
          <Text variant="heading">{m.habitsMeasurementTitle}</Text>
          <Text variant="body-sm" tone="muted">
            {subtitle}
          </Text>
        </View>

        <TextField
          testID={`${testIDPrefix}-primary-input`}
          label={labelWithUnit(
            primaryField?.label || m.habitsMeasurementTitle,
            unit
          )}
          placeholder={m.habitsEntryValuePlaceholder}
          value={valueText}
          onChangeText={onChangeText}
          keyboardType="numbers-and-punctuation"
          editable={canManage && !disabled}
          errorText={errorText}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
