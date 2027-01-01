import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from '../../../ui';
import type { DayHabit } from './dayModel';
import { MoodFace } from './MoodFace';
import { visualOf } from './visuals';

const SIZE = 44;
const RADIUS = 20.5;
const LENGTH = 2 * Math.PI * RADIUS;

/** The habit's picture in a ring that fills up to its goal. */
export function HabitRing({ habit }: { readonly habit: DayHabit }) {
  const theme = useTheme();
  const { value, goal, kind } = habit;
  if (kind === 'mood' && value) return <MoodFace mood={value} size={SIZE} />;
  const { icon, hue } = visualOf(habit.tracker);
  const { calm, ink } = theme.hues[hue];
  const part = goal > 0 ? Math.min(1, Math.max(0, (value ?? 0) / goal)) : 0;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.ring, { backgroundColor: calm }]}
    >
      {part > 0 ? (
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke={ink}
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray={[LENGTH * part, LENGTH]}
            rotation={-90}
            originX={SIZE / 2}
            originY={SIZE / 2}
          />
        </Svg>
      ) : null}
      <Ionicons name={icon} size={20} color={ink} accessible={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
