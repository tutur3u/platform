import { shiftDay } from '@tuturuuu/habits-core';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../../l10n';
import { Button, IconButton, Text, useTheme } from '../../../ui';
import { longDay } from './dayText';

/** The day on the page, and the ways to another one. */
export function DayBar({
  day,
  today,
  locale,
  onOpenDay,
  onChooseDay,
}: {
  readonly day: string;
  readonly today: string;
  readonly locale: Locale;
  readonly onOpenDay: (day: string) => void;
  /** Opens the calendar. */
  readonly onChooseDay: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isToday = day === today;
  const name = longDay(day, locale);
  return (
    <View style={[styles.bar, { gap: theme.space['1'] }]}>
      <IconButton
        testID="habits-day-previous"
        icon="chevron-back"
        accessibilityLabel={m.habitDayPrevious}
        onPress={() => onOpenDay(shiftDay(day, -1))}
        style={styles.first}
      />
      <Pressable
        testID="habits-day"
        accessibilityRole="button"
        accessibilityLabel={isToday ? `${m.habitDayToday}, ${name}` : name}
        accessibilityHint={m.habitDayChoose}
        onPress={onChooseDay}
        style={({ pressed }) => [
          styles.day,
          {
            minHeight: theme.mobile.touchTarget,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Text variant="heading" numberOfLines={1}>
          {isToday ? m.habitDayToday : name}
        </Text>
        {isToday ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {name}
          </Text>
        ) : null}
      </Pressable>
      {isToday ? null : (
        <Button
          testID="habits-day-today"
          label={m.habitDayToday}
          accessibilityLabel={m.habitDayBack}
          size="sm"
          variant="secondary"
          onPress={() => onOpenDay(today)}
        />
      )}
      <IconButton
        testID="habits-day-next"
        icon="chevron-forward"
        accessibilityLabel={m.habitDayNext}
        disabled={day >= today}
        onPress={() => onOpenDay(shiftDay(day, 1))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center' },
  first: { marginLeft: -12 },
  day: { flex: 1, justifyContent: 'center' },
});
