import React from 'react';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from '../../ui';

const BAR_HEIGHT = 56;

export interface DayBar {
  readonly key: string;
  /** Short enough for one of seven columns. */
  readonly weekday: string;
  readonly count: number;
  /** The day and its number in words. */
  readonly said: string;
}

export interface DayBarsState {
  readonly days: readonly DayBar[];
  readonly total: string;
}

/** A bar for each of seven days. The screen reader hears every number. */
export function DayBars({
  state: { days, total },
  name,
  testID,
  onOpen,
}: {
  readonly state: DayBarsState;
  readonly name: string;
  readonly testID: string;
  readonly onOpen: () => void;
}) {
  const theme = useTheme();
  const most = Math.max(1, ...days.map(({ count }) => count));
  return (
    <Pressable
      testID={`${testID}-days`}
      accessibilityRole="button"
      accessibilityLabel={[name, total, ...days.map(({ said }) => said)].join(
        '. '
      )}
      onPress={onOpen}
      style={{ gap: theme.space['2'] }}
    >
      <Text>{total}</Text>
      <View style={{ flexDirection: 'row', gap: theme.space['1'] }}>
        {days.map(({ key, weekday, count }) => (
          <View key={key} style={{ flex: 1, alignItems: 'center' }}>
            <View
              style={{
                height: BAR_HEIGHT,
                width: '100%',
                justifyContent: 'flex-end',
              }}
            >
              <View
                testID={`${testID}-bar`}
                style={{
                  // A day without any keeps a line to stand on.
                  height: count ? (count / most) * BAR_HEIGHT : 2,
                  borderRadius: count ? theme.radius.sm : 1,
                  backgroundColor: count
                    ? theme.hues.blue.fill
                    : theme.colors.border,
                }}
              />
            </View>
            <Text
              variant="body-sm"
              tone="muted"
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
            >
              {weekday}
            </Text>
            <Text variant="body-sm" maxFontSizeMultiplier={1.3}>
              {count}
            </Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
}
