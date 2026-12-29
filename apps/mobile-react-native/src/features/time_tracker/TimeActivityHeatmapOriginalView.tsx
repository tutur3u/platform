import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  addCalendarDays,
  compareCalendarDates,
  formatDateKey,
  isoWeekdayOfDate,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import { Card, Text, useTheme, type Theme } from '../../ui';
import {
  formatHeatmapMonthShort,
  formatWholeSecondsCompact,
} from './partsHelpers';
import type { TimeHeatmapActivityDay } from './partsTypes';

/** Resolves a Sorbet-valid heatmap cell fill color from whole-second duration. */
export function heatmapIntensityColor(
  theme: Theme,
  durationSeconds: number,
  maxDurationSeconds: number
): string {
  if (durationSeconds <= 0) {
    return theme.colors.surfaceSunken;
  }
  const ratio = Math.min(1, durationSeconds / Math.max(1, maxDurationSeconds));
  if (ratio <= 0.25) return theme.hues.green.calm;
  if (ratio <= 0.5) return theme.hues.teal.calm;
  if (ratio <= 0.75) return theme.hues.green.fill;
  return theme.colors.primary;
}

function sundayOfWeekContaining(date: CalendarDate): CalendarDate {
  const iso = isoWeekdayOfDate(date.year, date.month, date.day);
  const daysBack = iso === 7 ? 0 : iso;
  return addCalendarDays(date, -daysBack);
}

export function HeatmapLegendRow({ locale }: { readonly locale: Locale }) {
  const theme = useTheme();
  const m = getMessages(locale);
  const levels = [
    theme.colors.surfaceSunken,
    theme.hues.green.calm,
    theme.hues.teal.calm,
    theme.hues.green.fill,
    theme.colors.primary,
  ];
  return (
    <View style={[styles.legendRow, { gap: theme.space['1.5'] }]}>
      <Text variant="small" tone="muted">
        {m.timerHeatmapLegendLess}
      </Text>
      {levels.map((bg, idx) => (
        <View
          key={idx}
          style={[styles.legendCell, { backgroundColor: bg, borderRadius: 2 }]}
        />
      ))}
      <Text variant="small" tone="muted">
        {m.timerHeatmapLegendMore}
      </Text>
    </View>
  );
}

export function OriginalHeatmapView({
  activityByDate,
  maxDurationSeconds,
  today,
  locale,
}: {
  readonly activityByDate: ReadonlyMap<string, TimeHeatmapActivityDay>;
  readonly maxDurationSeconds: number;
  readonly today: CalendarDate;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  const numWeeks = 53;
  const endSunday = sundayOfWeekContaining(today);
  const startSunday = addCalendarDays(endSunday, -7 * (numWeeks - 1));

  const weekdayLabels = [
    m.timerHeatmapSun,
    m.timerHeatmapMon,
    m.timerHeatmapTue,
    m.timerHeatmapWed,
    m.timerHeatmapThu,
    m.timerHeatmapFri,
    m.timerHeatmapSat,
  ];

  const emittedMonths = new Set<string>();
  const weeks: Array<{
    monthLabel: string | null;
    days: Array<{ key: string; durationSeconds: number }>;
  }> = [];

  for (let wi = 0; wi < numWeeks; wi += 1) {
    const weekSunday = addCalendarDays(startSunday, wi * 7);
    let labelDate: CalendarDate | null = null;
    const days: Array<{ key: string; durationSeconds: number }> = [];

    for (let d = 0; d < 7; d += 1) {
      const date = addCalendarDays(weekSunday, d);
      if (date.day === 1 && labelDate === null) {
        labelDate = date;
      }
      const key = formatDateKey(date);
      const isFuture = compareCalendarDates(date, today) > 0;
      const durationSeconds = isFuture
        ? 0
        : (activityByDate.get(key)?.durationSeconds ?? 0);
      days.push({ key, durationSeconds });
    }

    if (labelDate === null && wi === 0) {
      labelDate = weekSunday;
    }

    let monthLabel: string | null = null;
    if (labelDate) {
      const mKey = `${labelDate.year}-${labelDate.month}`;
      if (!emittedMonths.has(mKey)) {
        emittedMonths.add(mKey);
        monthLabel = formatHeatmapMonthShort(labelDate.month, locale, true);
      }
    }

    weeks.push({ monthLabel, days });
  }

  return (
    <Card testID="time-heatmap-original-view">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.originalRow}>
          <View style={styles.weekdayColumn}>
            <View style={styles.monthHeaderSlot} />
            {weekdayLabels.map((label) => (
              <Text
                key={label}
                variant="small"
                tone="muted"
                style={styles.weekdaySlot}
              >
                {label}
              </Text>
            ))}
          </View>

          {weeks.map((week, wi) => (
            <View key={wi} style={styles.weekColumn}>
              <View style={styles.monthHeaderSlot}>
                {week.monthLabel ? (
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {week.monthLabel}
                  </Text>
                ) : null}
              </View>
              {week.days.map((day) => (
                <View
                  key={day.key}
                  testID={`time-heatmap-cell-${day.key}`}
                  accessibilityLabel={`${day.key}: ${formatWholeSecondsCompact(day.durationSeconds, locale)}`}
                  style={[
                    styles.gridCell,
                    {
                      backgroundColor: heatmapIntensityColor(
                        theme,
                        day.durationSeconds,
                        maxDurationSeconds
                      ),
                    },
                  ]}
                />
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </Card>
  );
}

const styles = StyleSheet.create({
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  legendCell: {
    width: 10,
    height: 10,
  },
  originalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 2,
  },
  weekdayColumn: {
    marginRight: 4,
    gap: 2,
  },
  monthHeaderSlot: {
    height: 18,
    justifyContent: 'center',
  },
  weekdaySlot: {
    height: 14,
    lineHeight: 14,
  },
  weekColumn: {
    width: 16,
    gap: 2,
    alignItems: 'center',
  },
  gridCell: {
    width: 14,
    height: 14,
    borderRadius: 2,
  },
});
