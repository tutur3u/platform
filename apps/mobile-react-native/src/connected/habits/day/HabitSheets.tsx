import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../../l10n';
import { Button, Sheet, Text, useTheme } from '../../../ui';
import { amountText, MOODS, moodWord } from './amounts';
import type { DayHabit } from './dayModel';
import { MoodFace } from './MoodFace';

/** One tap on a face is enough. */
export function MoodSheet({
  habit,
  locale,
  onChoose,
  onClose,
}: {
  readonly habit: DayHabit | null;
  readonly locale: Locale;
  readonly onChoose: (habit: DayHabit, mood: number) => void;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  return (
    <Sheet
      visible={habit !== null}
      onClose={onClose}
      title={m.habitDayMoodAsk}
      closeLabel={m.commonClose}
      testID="habits-mood-sheet"
    >
      <View style={styles.faces}>
        {MOODS.map((mood) => {
          const word = moodWord(mood, locale);
          const isNow = habit?.value === mood;
          return (
            <Pressable
              key={mood}
              testID={`habits-mood-${mood}`}
              accessibilityRole="button"
              accessibilityLabel={word}
              accessibilityState={{ selected: isNow }}
              onPress={() => {
                onClose();
                if (habit) onChoose(habit, mood);
              }}
              style={({ pressed }) => [
                styles.face,
                {
                  gap: theme.space['1'],
                  paddingVertical: theme.space['2'],
                  borderRadius: theme.radius.md,
                  backgroundColor: isNow
                    ? theme.colors.accent
                    : pressed
                      ? theme.colors.hover
                      : 'transparent',
                },
              ]}
            >
              <MoodFace mood={mood} size={44} />
              <Text
                variant="small"
                align="center"
                maxFontSizeMultiplier={1.4}
                accessible={false}
              >
                {word}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

/** The other amounts of a habit, and its form. */
export function AmountSheet({
  habit,
  locale,
  onAdd,
  onOpenForm,
  onClose,
}: {
  readonly habit: DayHabit | null;
  readonly locale: Locale;
  readonly onAdd: (habit: DayHabit, amount: number) => void;
  readonly onOpenForm: (habit: DayHabit) => void;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  return (
    <Sheet
      visible={habit !== null}
      onClose={onClose}
      title={habit?.tracker.name}
      closeLabel={m.commonClose}
      testID="habits-amount-sheet"
    >
      {habit ? (
        <View style={{ gap: theme.space['2'] }}>
          {habit.amounts.map((amount) => (
            <Button
              key={amount}
              testID={`habits-amount-${amount}`}
              label={`+${amountText(habit.tracker, amount, locale)}`}
              variant="secondary"
              fullWidth
              onPress={() => {
                onClose();
                onAdd(habit, amount);
              }}
            />
          ))}
          <Button
            testID="habits-amount-form"
            label={m.habitDayOwnAmount}
            variant="outline"
            fullWidth
            onPress={() => {
              onClose();
              onOpenForm(habit);
            }}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  faces: { flexDirection: 'row' },
  face: { flex: 1, alignItems: 'center' },
});
