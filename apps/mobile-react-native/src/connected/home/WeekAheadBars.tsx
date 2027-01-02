import React from 'react';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from '../../ui';
import type { WeekAheadState } from './weekAhead';

const BAR_HEIGHT = 56;

/** A bar for each of the next days. The screen reader hears every number. */
export function WeekAheadBars({
  state: { days, total },
  name,
  onOpen,
}: {
  readonly state: WeekAheadState;
  readonly name: string;
  readonly onOpen: () => void;
}) {
  const theme = useTheme();
  const most = Math.max(1, ...days.map(({ count }) => count));
  return (
    <Pressable
      testID="home-week-ahead-days"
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
                testID="home-week-ahead-bar"
                style={{
                  // A day without events keeps a line to stand on.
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
