import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { IconButton, Text, useTheme } from '../../../ui';
import { amountText, moodWord } from './amounts';
import type { DayHabit } from './dayModel';
import {
  HabitActions,
  type HabitActs,
  type RunningTimer,
} from './HabitActions';
import { HabitRing } from './HabitRing';
import { WeekMarks } from './WeekMarks';

export interface HabitDayRowProps {
  readonly habit: DayHabit;
  readonly day: string;
  readonly isToday: boolean;
  readonly timer: RunningTimer | null;
  readonly busy: boolean;
  /** Everything stands in one line, as on a tablet. */
  readonly wide: boolean;
  readonly locale: Locale;
  readonly acts: HabitActs;
  readonly onOpenDay: (day: string) => void;
}

/** One habit on one day, with the week that led up to it. */
export function HabitDayRow({
  habit,
  day,
  isToday,
  timer,
  busy,
  wide,
  locale,
  acts,
  onOpenDay,
}: HabitDayRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { id, tracker, streak, weekMet } = habit;
  const isTiming = timer?.habitId === id;
  const stands = isTiming ? m.habitDayTimerRunning : standing(habit, locale);
  const details = [
    weekMet &&
      formatMessage(m.habitDayWeekMet, {
        met: weekMet.met,
        wanted: weekMet.wanted,
      }),
    streak > 0 &&
      formatMessage(
        tracker.targetPeriod === 'daily'
          ? m.habitsStreakDays
          : m.habitsStreakWeeks,
        { count: streak },
        locale
      ),
  ].filter((text): text is string => Boolean(text));

  const about = (
    <Pressable
      testID={`habit-open-${id}`}
      accessibilityRole="button"
      accessibilityLabel={[tracker.name, stands, ...details].join(', ')}
      accessibilityActions={
        habit.kind === 'amount'
          ? [{ name: 'more', label: m.habitDayOtherAmounts }]
          : undefined
      }
      onAccessibilityAction={() => acts.more(habit)}
      onPress={() => acts.open(habit)}
      onLongPress={() => acts.more(habit)}
      style={({ pressed }) => [
        styles.about,
        { gap: theme.space['3'], opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <HabitRing habit={habit} />
      <View style={styles.words}>
        <Text variant="ui" numberOfLines={2}>
          {tracker.name}
        </Text>
        <Text variant="body-sm" tone={habit.reached ? 'green' : 'muted'}>
          {stands}
        </Text>
        {details.length > 0 ? (
          <Text variant="small" tone="muted">
            {details.join(' · ')}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
  const week = (
    <WeekMarks habit={habit} day={day} locale={locale} onOpenDay={onOpenDay} />
  );
  // It keeps its place, so that no other button moves under the finger.
  const undo = (
    <View style={{ width: theme.mobile.touchTarget }}>
      {habit.canUndo && habit.kind !== 'check' ? (
        <IconButton
          testID={`habit-undo-${id}`}
          icon="arrow-undo"
          size={18}
          disabled={busy}
          accessibilityLabel={formatMessage(m.habitDayUndo, {
            name: tracker.name,
          })}
          onPress={() => acts.undo(habit)}
        />
      ) : null}
    </View>
  );
  const actions = (
    <HabitActions
      habit={habit}
      timer={timer}
      isToday={isToday}
      busy={busy}
      locale={locale}
      acts={acts}
    />
  );
  const space = {
    gap: theme.space['2'],
    paddingHorizontal: theme.space['3'],
    paddingVertical: theme.space['2'],
  };
  return wide ? (
    <View testID={`habit-row-${id}`} style={[styles.line, space]}>
      {about}
      <View style={styles.wideWeek}>{week}</View>
      <View style={styles.wideActions}>
        {undo}
        {actions}
      </View>
    </View>
  ) : (
    <View testID={`habit-row-${id}`} style={space}>
      <View style={[styles.line, { gap: theme.space['2'] }]}>
        {about}
        {actions}
      </View>
      <View style={[styles.line, { gap: theme.space['1'] }]}>
        {week}
        {undo}
      </View>
    </View>
  );
}

/** Where the day stands. Past the goal only the total says something. */
export function standing(habit: DayHabit, locale: Locale): string {
  const m = getMessages(locale);
  const { kind, value, goal, tracker, off } = habit;
  if (value === null) return m.commonLoading;
  if (off && !value) return m.habitDayOff;
  if (kind === 'mood') {
    return value ? moodWord(value, locale) : m.habitDayMoodNone;
  }
  const isDaily = tracker.targetPeriod === 'daily';
  if (kind === 'check' && isDaily) {
    return value ? m.habitDayDoneWord : m.habitDayNotDone;
  }
  const total = amountText(tracker, value, locale);
  const text =
    value > goal ? total : `${total} / ${amountText(tracker, goal, locale)}`;
  return isDaily ? text : `${text} ${m.habitDayPerWeek}`;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  about: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  words: { flex: 1, gap: 1 },
  wideWeek: { width: 308, flexDirection: 'row' },
  wideActions: {
    minWidth: 200,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
});
