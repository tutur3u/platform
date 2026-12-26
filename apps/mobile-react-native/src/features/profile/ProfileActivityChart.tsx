import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { type Locale } from '../../l10n';
import { useTheme } from '../../ui';
import type { ProfileDailyActivity } from './partsTypes';
import { buildActivityHeatmapDays } from './profilePartsLogic';

export interface ProfileActivityChartProps {
  activity: readonly ProfileDailyActivity[];
  locale?: Locale;
  now?: Date;
  timeZone?: string;
  testID?: string;
}

const COLUMNS = 14;
const ROWS = 6;

/**
 * Read-only 12-week (84-day) heatmap matching Flutter `ProfileActivityChart`.
 * Shared days never link to private timer history.
 */
export function ProfileActivityChart({
  activity,
  locale = 'en',
  now,
  timeZone,
  testID = 'profile-activity-chart',
}: ProfileActivityChartProps) {
  const theme = useTheme();
  const cells = useMemo(
    () => buildActivityHeatmapDays(activity, { now, timeZone, locale }),
    [activity, locale, now, timeZone]
  );

  const rows = useMemo(() => {
    const grouped = [];
    for (let row = 0; row < ROWS; row += 1) {
      grouped.push(cells.slice(row * COLUMNS, (row + 1) * COLUMNS));
    }
    return grouped;
  }, [cells]);

  return (
    <View testID={testID} style={[styles.grid, { gap: theme.space['1'] }]}>
      {rows.map((rowCells, rowIndex) => (
        <View key={rowIndex} style={[styles.row, { gap: theme.space['1'] }]}>
          {rowCells.map((cell) => (
            <View
              key={cell.dateKey}
              testID={`activity-chart-cell-${cell.dateKey}`}
              accessible
              accessibilityLabel={cell.accessibilityLabel}
              style={[
                styles.cell,
                {
                  borderRadius: theme.radius.sm / 2,
                  backgroundColor:
                    cell.seconds > 0
                      ? theme.hues.blue.ink
                      : theme.colors.surfaceSunken,
                  opacity: cell.seconds > 0 ? cell.intensity : 1,
                },
              ]}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    width: '100%',
    maxWidth: 600,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cell: {
    flex: 1,
    aspectRatio: 1,
  },
});
