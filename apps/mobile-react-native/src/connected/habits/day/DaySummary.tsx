import { Ionicons } from '@expo/vector-icons';
import React, { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { Button, Text, useTheme } from '../../../ui';
import { amountText } from './amounts';
import { type DayHabit, dueOn, nextOf } from './dayModel';
import {
  HabitActions,
  type HabitActs,
  type RunningTimer,
} from './HabitActions';
import { HabitRing } from './HabitRing';
import { ProgressBar } from './ProgressBar';

/** How long a tap is ignored after another habit took the place of one. */
const SETTLE_MS = 600;

/** Where the day stands, and the one thing to do next. */
export function DaySummary({
  habits,
  isToday,
  timer,
  busy,
  locale,
  acts,
  onDiscardTimer,
}: {
  readonly habits: readonly DayHabit[];
  readonly isToday: boolean;
  readonly timer: RunningTimer | null;
  readonly busy: ReadonlySet<string>;
  readonly locale: Locale;
  readonly acts: HabitActs;
  readonly onDiscardTimer: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const due = dueOn(habits);
  const done = due.filter(({ reached }) => reached).length;
  const next = isToday ? nextOf(habits, timer?.habitId ?? null) : null;
  const nextId = next?.id ?? null;
  const shown = useRef({ id: nextId, at: 0 });
  if (shown.current.id !== nextId) {
    shown.current = { id: nextId, at: Date.now() };
  }
  // A second quick tap was meant for the habit that stood here before.
  const settled =
    <Args extends readonly unknown[]>(act: (...args: Args) => void) =>
    (...args: Args) => {
      if (Date.now() - shown.current.at >= SETTLE_MS) act(...args);
    };
  const isTiming = next !== null && timer?.habitId === next.id;
  const isLost = isToday && timer !== null && !isTiming;
  const title = formatMessage(isToday ? m.habitDayDoneToday : m.habitDayDone, {
    done,
    all: due.length,
  });
  return (
    <View
      testID="habits-summary"
      style={{ gap: theme.space['3'], paddingVertical: theme.space['1'] }}
    >
      <View style={{ gap: theme.space['2'] }}>
        <Text variant="ui">{title}</Text>
        <ProgressBar part={due.length > 0 ? done / due.length : 0} />
      </View>
      {next ? (
        <View style={[styles.line, { gap: theme.space['3'] }]}>
          <HabitRing habit={next} />
          <View style={styles.words} accessibilityLiveRegion="polite">
            <Text variant="ui" numberOfLines={2}>
              {formatMessage(m.habitDayNextUp, { name: next.tracker.name })}
            </Text>
            <Text variant="body-sm" tone="muted">
              {isTiming ? m.habitDayTimerRunning : leftText(next, locale)}
            </Text>
          </View>
          <HabitActions
            habit={next}
            timer={timer}
            isToday={isToday}
            busy={busy.has(next.id)}
            prominent
            locale={locale}
            acts={{
              ...acts,
              add: settled(acts.add),
              toggle: settled(acts.toggle),
              askMood: settled(acts.askMood),
              openForm: settled(acts.openForm),
              startTimer: settled(acts.startTimer),
            }}
          />
        </View>
      ) : (
        <View style={[styles.line, { gap: theme.space['2'] }]}>
          {isToday && due.length > 0 ? (
            <Ionicons
              name="sparkles"
              size={18}
              color={theme.hues.green.ink}
              accessible={false}
            />
          ) : null}
          <Text
            variant="body-sm"
            tone="muted"
            accessibilityLiveRegion="polite"
            style={styles.words}
          >
            {!isToday
              ? m.habitDayFilling
              : due.length > 0
                ? m.habitDayAllDone
                : m.habitDayAllOff}
          </Text>
        </View>
      )}
      {isTiming || isLost ? (
        <View style={[styles.line, { gap: theme.space['2'] }]}>
          <Text variant="small" tone="muted" style={styles.words}>
            {isLost
              ? m.habitDayTimerRunning
              : timer && timer.minutes < 1
                ? m.habitDayTimerEarly
                : ''}
          </Text>
          <Button
            testID="habit-timer-discard"
            size="sm"
            variant="ghost"
            label={m.habitDayTimerDiscard}
            accessibilityLabel={m.habitDayTimerDiscardTitle}
            onPress={onDiscardTimer}
          />
        </View>
      ) : null}
    </View>
  );
}

function leftText(
  { kind, goal, value, tracker }: DayHabit,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (kind === 'mood') return m.habitDayMoodNext;
  if (kind === 'check') return m.habitDayNotDone;
  return formatMessage(m.habitDayLeft, {
    amount: amountText(tracker, Math.max(0, goal - (value ?? 0)), locale),
  });
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  words: { flex: 1 },
});
