import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { Button, IconButton, useTheme } from '../../../ui';
import { amountText, minutesText, moodWord } from './amounts';
import type { DayHabit } from './dayModel';

/** What can be done with a habit on the day of the page. */
export interface HabitActs {
  readonly add: (habit: DayHabit, amount: number) => void;
  readonly toggle: (habit: DayHabit) => void;
  readonly undo: (habit: DayHabit) => void;
  /** Asks for the mood. */
  readonly askMood: (habit: DayHabit) => void;
  /** Shows the other amounts and the way to the form. */
  readonly more: (habit: DayHabit) => void;
  readonly openForm: (habit: DayHabit) => void;
  readonly open: (habit: DayHabit) => void;
  readonly startTimer: (habit: DayHabit) => void;
  readonly finishTimer: (habit: DayHabit) => void;
}

export interface RunningTimer {
  readonly habitId: string;
  /** Whole minutes so far. */
  readonly minutes: number;
}

/** The one thing to press for a habit, as short as it gets. */
export function HabitActions({
  habit,
  timer,
  isToday,
  busy,
  prominent = false,
  locale,
  acts,
}: {
  readonly habit: DayHabit;
  readonly timer: RunningTimer | null;
  readonly isToday: boolean;
  readonly busy: boolean;
  /** For the next habit. In a list of many no button stands out. */
  readonly prominent?: boolean;
  readonly locale: Locale;
  readonly acts: HabitActs;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { id, kind, tracker, amounts, reached } = habit;
  const { name } = tracker;
  const variant = prominent ? 'primary' : 'secondary';
  const common = { size: 'sm', disabled: busy } as const;
  // The next habit stands in the list as well.
  const part = prominent ? 'next' : 'habit';
  if (timer?.habitId === id) {
    const time = minutesText(timer.minutes, locale);
    return (
      <Button
        {...common}
        testID={`${part}-timer-save-${id}`}
        icon="stop"
        label={formatMessage(m.habitDayTimerSave, { time })}
        accessibilityHint={timer.minutes < 1 ? m.habitDayTimerEarly : undefined}
        disabled={busy || timer.minutes < 1}
        onPress={() => acts.finishTimer(habit)}
      />
    );
  }
  const main = (() => {
    switch (kind) {
      case 'amount': {
        const amount = amounts[0] ?? 1;
        const text = amountText(tracker, amount, locale);
        return (
          <Button
            {...common}
            testID={`${part}-add-${id}`}
            variant={variant}
            label={`+${text}`}
            accessibilityLabel={formatMessage(m.habitDayAdd, {
              amount: text,
              name,
            })}
            onPress={() => acts.add(habit, amount)}
          />
        );
      }
      case 'check':
        return (
          <IconButton
            testID={`${part}-check-${id}`}
            icon={reached ? 'checkmark-circle' : 'ellipse-outline'}
            size={28}
            disabled={busy}
            accessibilityLabel={formatMessage(
              reached ? m.habitDayMarkNotDone : m.habitDayMarkDone,
              { name }
            )}
            onPress={() => acts.toggle(habit)}
          />
        );
      case 'mood':
        return habit.value ? (
          <IconButton
            testID={`${part}-mood-${id}`}
            icon="pencil"
            disabled={busy}
            accessibilityLabel={formatMessage(m.habitDayMoodChange, {
              name,
              value: moodWord(habit.value, locale),
            })}
            onPress={() => acts.askMood(habit)}
          />
        ) : (
          <Button
            {...common}
            testID={`${part}-mood-${id}`}
            variant={variant}
            label={m.habitDayMoodCheckIn}
            accessibilityLabel={`${m.habitDayMoodCheckIn}: ${name}`}
            onPress={() => acts.askMood(habit)}
          />
        );
      case 'form':
        return (
          <Button
            {...common}
            testID={`${part}-log-${id}`}
            variant={variant}
            label={m.habitDayLog}
            accessibilityLabel={formatMessage(m.habitDayLogNamed, { name })}
            onPress={() => acts.openForm(habit)}
          />
        );
    }
  })();
  return (
    <View style={[styles.row, { gap: theme.space['1'] }]}>
      {habit.canTime && isToday && !timer ? (
        <IconButton
          testID={`${part}-timer-start-${id}`}
          icon="play"
          disabled={busy}
          accessibilityLabel={formatMessage(m.habitDayTimerStart, { name })}
          onPress={() => acts.startTimer(habit)}
        />
      ) : null}
      {main}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
