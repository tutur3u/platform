import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../../l10n';
import { Text, useTheme } from '../../../ui';
import { amountText, moodWord } from './amounts';
import type { DayHabit, WeekDay } from './dayModel';
import { longDay, shortWeekday } from './dayText';
import { MoodFace } from './MoodFace';
import { visualOf } from './visuals';

const MARK = 22;

/** Seven days up to the one on the page. A tap opens that day. */
export function WeekMarks({
  habit,
  day,
  locale,
  onOpenDay,
}: {
  readonly habit: DayHabit;
  readonly day: string;
  readonly locale: Locale;
  readonly onOpenDay: (day: string) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.week}>
      {habit.week.map((item) => {
        const isShown = item.day === day;
        return (
          <Pressable
            key={item.day}
            testID={`habit-${habit.id}-day-${item.day}`}
            accessibilityRole="button"
            accessibilityLabel={`${longDay(item.day, locale)}, ${markText(habit, item, locale)}`}
            accessibilityState={{ selected: isShown }}
            onPress={() => onOpenDay(item.day)}
            style={({ pressed }) => [
              styles.day,
              {
                minHeight: theme.mobile.touchTarget,
                borderRadius: theme.radius.md,
                backgroundColor: isShown
                  ? theme.colors.accent
                  : pressed
                    ? theme.colors.hover
                    : 'transparent',
              },
            ]}
          >
            <Text
              variant="small"
              tone={isShown ? 'default' : 'muted'}
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              style={styles.name}
            >
              {shortWeekday(item.day, locale)}
            </Text>
            <Mark habit={habit} item={item} />
          </Pressable>
        );
      })}
    </View>
  );
}

function Mark({
  habit,
  item: { mark, value },
}: {
  readonly habit: DayHabit;
  readonly item: WeekDay;
}) {
  const theme = useTheme();
  const { hue } = visualOf(habit.tracker);
  const { calm, ink } = theme.hues[hue];
  const box = [styles.mark, { borderRadius: theme.radius.sm }];
  if (habit.kind === 'mood' && value) {
    return <MoodFace mood={value} size={MARK} />;
  }
  switch (mark) {
    case 'reached':
      return (
        <View style={[box, { backgroundColor: calm }]}>
          <Ionicons name="checkmark" size={15} color={ink} accessible={false} />
        </View>
      );
    case 'begun':
      return (
        <View style={[box, styles.begun, { borderColor: ink }]}>
          <View style={[styles.half, { backgroundColor: ink }]} />
        </View>
      );
    case 'off':
      return (
        <View style={box}>
          <View
            style={[
              styles.off,
              { backgroundColor: theme.colors.mutedForeground },
            ]}
          />
        </View>
      );
    case 'empty':
      return (
        <View style={box}>
          <View
            style={[
              styles.empty,
              { backgroundColor: theme.colors.mutedForeground },
            ]}
          />
        </View>
      );
    case null:
      // Not loaded, which is not the same as nothing done.
      return (
        <View style={[box, { backgroundColor: theme.colors.surfaceSunken }]} />
      );
  }
}

function markText(
  habit: DayHabit,
  { mark, value }: WeekDay,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (mark === null) return m.commonLoading;
  if (!value) return mark === 'off' ? m.habitDayOff : m.habitDayNothing;
  if (habit.kind === 'mood') return moodWord(value, locale);
  if (habit.kind === 'check') return m.habitDayDoneWord;
  const amount = amountText(habit.tracker, value, locale);
  if (habit.tracker.targetPeriod !== 'daily') return amount;
  return `${amount}, ${mark === 'reached' ? m.habitDayReached : m.habitDayOpen}`;
}

const styles = StyleSheet.create({
  week: { flex: 1, flexDirection: 'row' },
  day: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  name: { fontSize: 11, lineHeight: 14, fontWeight: '500' },
  mark: {
    width: MARK,
    height: MARK,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  begun: { borderWidth: 1, justifyContent: 'flex-end' },
  half: { width: '100%', height: '45%', opacity: 0.4 },
  off: { width: 12, height: 2, borderRadius: 1, opacity: 0.6 },
  empty: { width: 6, height: 6, borderRadius: 3, opacity: 0.5 },
});
