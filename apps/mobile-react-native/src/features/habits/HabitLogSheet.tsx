import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import {
  Button,
  DateField,
  Sheet,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { parseHabitPositiveDecimal } from './habitNumbers';

export interface HabitLogDraft {
  habitId: string;
  value: number;
  dateLabel: string;
  note: string;
}

export interface HabitLogSheetProps {
  visible: boolean;
  habitId: string | null;
  habitName: string;
  initialTotal: number;
  entryDateLabel: string;
  locale: Locale;
  /** Optional decimal parser supplied by habits logic. */
  parseValue?: (raw: string, locale: Locale) => number | null;
  onPressEntryDate?: () => void;
  onLogEntry: (draft: HabitLogDraft) => void | Promise<void>;
  onLogEntryError?: (error: unknown) => void;
  onClose: () => void;
}

function defaultParseHabitValue(raw: string, locale: Locale): number | null {
  return parseHabitPositiveDecimal(raw, locale);
}

export function HabitLogSheet({
  visible,
  habitId,
  habitName,
  initialTotal,
  entryDateLabel,
  locale,
  parseValue = defaultParseHabitValue,
  onPressEntryDate,
  onLogEntry,
  onLogEntryError,
  onClose,
}: HabitLogSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [valueInput, setValueInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const wasVisibleRef = useRef(false);
  const activeHabitIdRef = useRef<string | null>(null);

  const { isLocked, run } = useSubmitLock({ onError: onLogEntryError });

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    const switchedHabit = visible && habitId !== activeHabitIdRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      activeHabitIdRef.current = null;
      return;
    }
    if (justOpened || switchedHabit) {
      activeHabitIdRef.current = habitId;
      setValueInput(
        initialTotal > 0
          ? toAmountInputText(String(initialTotal), locale === 'vi' ? ',' : '.')
          : ''
      );
      setNoteInput('');
      setSubmitted(false);
    }
  }, [visible, habitId, initialTotal, locale]);

  const parsedValue = parseValue(valueInput, locale);
  const valueInvalid =
    valueInput.trim().length === 0 ||
    parsedValue === null ||
    !Number.isFinite(parsedValue) ||
    parsedValue <= 0;

  const handleSave = () => {
    setSubmitted(true);
    if (isLocked || !habitId || valueInvalid || parsedValue === null) return;
    const note = noteInput.trim();
    run(() => {
      const result = onLogEntry({
        habitId,
        value: parsedValue,
        dateLabel: entryDateLabel,
        note,
      });
      if (result && typeof (result as Promise<void>).then === 'function') {
        return result.then(() => {
          onClose();
        });
      }
      onClose();
      return undefined;
    });
  };

  return (
    <Sheet
      visible={visible}
      dismissDisabled={isLocked}
      title={
        habitName
          ? `${m.habitsLogEntryTitle} · ${habitName}`
          : m.habitsLogEntryTitle
      }
      closeLabel={m.commonClose}
      onClose={onClose}
    >
      <View style={{ gap: theme.space['3'] }}>
        <TextField
          label={m.habitsTodayTotalHint}
          value={valueInput}
          onChangeText={setValueInput}
          placeholder={m.habitsEntryValuePlaceholder}
          keyboardType="numbers-and-punctuation"
          editable={!isLocked}
          errorText={
            submitted && valueInvalid
              ? m.habitsQuickLogValueRequired
              : undefined
          }
          testID="habit-log-value"
        />
        {onPressEntryDate ? (
          <DateField
            label={m.habitsEntryDateLabel}
            value={entryDateLabel}
            placeholder={m.placeholderSelectDate}
            disabled={isLocked}
            onPress={onPressEntryDate}
          />
        ) : null}
        <TextArea
          label={m.habitsEntryNoteLabel}
          value={noteInput}
          onChangeText={setNoteInput}
          placeholder={m.habitsEntryNotePlaceholder}
          editable={!isLocked}
          minHeight={112}
          testID="habit-log-note"
        />
        <Button
          label={m.habitsSaveEntry}
          loading={isLocked}
          disabled={isLocked}
          onPress={handleSave}
          fullWidth
          testID="habit-log-save"
        />
      </View>
    </Sheet>
  );
}
