import { Ionicons } from '@expo/vector-icons';
import {
  DAY_POINTS,
  levelStart,
  unlocks,
  WEEK_POINTS,
} from '@tuturuuu/habits-core';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { Text, useTheme } from '../../../ui';
import { ProgressBar } from './ProgressBar';
import type { GardenState } from './dayModel';
import { GardenScene } from './GardenScene';
import { gardenPart } from './gardenWords';

/** The level in one line, and the garden itself when it is opened. */
export function GardenCard({
  garden,
  locale,
}: {
  /** Null while not every day is known. */
  readonly garden: GardenState | null;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  if (!garden) return null;
  const { points, level } = garden;
  const from = levelStart(level);
  const next = levelStart(level + 1);
  const toNext = formatMessage(m.gardenToLevel, {
    points: number(next - points),
    level: number(level + 1),
  });
  const title = formatMessage(m.gardenLevel, { level: number(level) });
  const earned = formatMessage(m.gardenPoints, { points: number(points) });
  const joins = unlocks.find((item) => item.level > level);
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
        },
      ]}
    >
      <Pressable
        testID="habits-garden"
        accessibilityRole="button"
        accessibilityLabel={`${m.gardenTitle}. ${title}, ${earned}. ${toNext}`}
        accessibilityHint={open ? m.gardenHide : m.gardenShow}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [
          styles.line,
          {
            minHeight: theme.mobile.touchTarget,
            gap: theme.space['3'],
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            backgroundColor: pressed ? theme.colors.hover : 'transparent',
          },
        ]}
      >
        <Ionicons
          name="leaf"
          size={18}
          color={theme.hues.green.ink}
          accessible={false}
        />
        <Text variant="ui-sm">{title}</Text>
        <View style={styles.bar}>
          <ProgressBar part={(points - from) / (next - from)} />
        </View>
        <Text variant="small" tone="muted">
          {earned}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={theme.colors.mutedForeground}
          accessible={false}
        />
      </Pressable>
      {open ? (
        <>
          <GardenScene garden={garden} height={128} locale={locale} />
          <View style={{ padding: theme.space['3'], gap: theme.space['1'] }}>
            <Text variant="small">
              {toNext}
              {joins
                ? ` · ${formatMessage(m.gardenJoins, {
                    level: number(joins.level),
                    name: gardenPart(joins.id, locale),
                  })}`
                : ''}
            </Text>
            <Text variant="small" tone="muted">
              {formatMessage(m.gardenRules, {
                day: DAY_POINTS,
                week: WEEK_POINTS,
              })}
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, overflow: 'hidden' },
  line: { flexDirection: 'row', alignItems: 'center' },
  bar: { flex: 1 },
});
