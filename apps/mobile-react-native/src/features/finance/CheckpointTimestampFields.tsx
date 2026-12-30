import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, DateField, useTheme } from '../../ui';
import {
  formatCheckpointDateParts,
  mergeDateIntoIso,
  mergeTimeIntoIso,
} from './checkpointLogic';
import type { CheckpointDatePickerHandler } from './checkpointTypes';

export interface CheckpointTimestampFieldsProps {
  /** Account + workspace scope key; late picker answers after a switch are ignored. */
  scopeKey: string;
  /** Optional wallet/checkpoint identity within the scope. */
  recordKey?: string;
  valueIso: string;
  locale: Locale;
  disabled?: boolean;
  errorText?: string | null;
  onChangeIso: (nextIso: string) => void;
  onPickDate?: CheckpointDatePickerHandler;
  onPickTime?: CheckpointDatePickerHandler;
  onPickDateTime?: CheckpointDatePickerHandler;
  testIDPrefix: string;
}

/**
 * Date and time selector matching Flutter's `CheckpointTimestamp` widget
 * (date range 1900..2100 + time picker).
 */
export function CheckpointTimestampFields({
  scopeKey,
  recordKey = '',
  valueIso,
  locale,
  disabled = false,
  errorText,
  onChangeIso,
  onPickDate,
  onPickTime,
  onPickDateTime,
  testIDPrefix,
}: CheckpointTimestampFieldsProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const parts = formatCheckpointDateParts(valueIso, locale);
  const epochRef = useRef(0);
  const latestIsoRef = useRef(valueIso);
  latestIsoRef.current = valueIso;

  useEffect(() => {
    epochRef.current += 1;
  }, [scopeKey, recordKey]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const handlePickDate = async () => {
    if (disabled) return;
    const epoch = epochRef.current;
    const baseIso = latestIsoRef.current;
    if (onPickDate) {
      const picked = await onPickDate(baseIso);
      if (epoch !== epochRef.current) return;
      if (typeof picked === 'string' && picked.trim().length > 0) {
        onChangeIso(mergeDateIntoIso(latestIsoRef.current, picked));
      }
      return;
    }
    if (onPickDateTime) {
      const picked = await onPickDateTime(baseIso);
      if (epoch !== epochRef.current) return;
      if (typeof picked === 'string' && picked.trim().length > 0) {
        onChangeIso(picked.trim());
      }
    }
  };

  const handlePickTime = async () => {
    if (disabled || !onPickTime) return;
    const epoch = epochRef.current;
    const baseIso = latestIsoRef.current;
    const picked = await onPickTime(baseIso);
    if (epoch !== epochRef.current) return;
    if (typeof picked === 'string' && picked.trim().length > 0) {
      onChangeIso(mergeTimeIntoIso(latestIsoRef.current, picked));
    }
  };

  const dateDisplay = onPickTime
    ? (parts?.dateLabel ?? null)
    : (parts?.dateTimeLabel ?? null);

  return (
    <View style={{ gap: theme.space['2'] }}>
      <DateField
        testID={`${testIDPrefix}-date`}
        label={m.financeCheckpointsCheckedAt}
        placeholder={m.placeholderSelectDate}
        value={dateDisplay}
        disabled={disabled || (!onPickDate && !onPickDateTime)}
        errorText={errorText ?? undefined}
        onPress={handlePickDate}
      />
      {onPickTime ? (
        <View style={[styles.timeRow, { gap: theme.space['2'] }]}>
          <Button
            testID={`${testIDPrefix}-time`}
            label={
              parts?.timeLabel ?? m.financeCheckpointsSelectTimePlaceholder
            }
            icon="time-outline"
            variant="outline"
            disabled={disabled}
            accessibilityLabel={`${m.financeCheckpointsCheckedAt}, ${parts?.timeLabel ?? m.financeCheckpointsSelectTimePlaceholder}`}
            onPress={handlePickTime}
            fullWidth
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
