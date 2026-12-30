import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { FirstDayIndex } from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarDays,
  compareCalendarDates,
  daysInMonth,
  formatDateKey,
  isoWeekdayOfDate,
  parseDateKey,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import { Card, IconButton, Text, useTheme } from '../../ui';
import {
  formatHeatmapMonthShort,
  formatHeatmapMonthYear,
  formatWholeSecondsCompact,
} from './partsHelpers';
import type { TimeHeatmapActivityDay } from './partsTypes';
import { heatmapIntensityColor } from './TimeActivityHeatmapOriginalView';

export function YearOverviewCard({
  dailyActivity,
  selectedMonth,
  today,
  locale,
  onSelectMonth,
}: {
  readonly dailyActivity: readonly TimeHeatmapActivityDay[];
  readonly selectedMonth: CalendarDate;
  readonly today: CalendarDate;
  readonly locale: Locale;
  readonly onSelectMonth: (month: CalendarDate) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const year = selectedMonth.year;

  const monthlyTotals = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    durationSeconds: 0,
    activeDays: 0,
  }));

  let activeDaysYear = 0;
  for (const day of dailyActivity) {
    const parsed = parseDateKey(day.dateKey);
    if (!parsed || parsed.year !== year) continue;
    const bucket = monthlyTotals[parsed.month - 1];
    if (!bucket) continue;
    const whole = Math.max(0, Math.floor(day.durationSeconds));
    bucket.durationSeconds += whole;
    if (whole > 0) {
      bucket.activeDays += 1;
      activeDaysYear += 1;
    }
  }

  const maxMonthDuration = Math.max(
    1,
    ...monthlyTotals.map((item) => item.durationSeconds)
  );

  return (
    <Card testID="time-heatmap-year-overview">
      <View style={{ gap: theme.space['2'] }}>
        <View style={styles.spreadRow}>
          <Text variant="ui-sm">{`${m.timerHeatmapYearPattern} ${year}`}</Text>
          <Text variant="small" tone="muted">
            {formatMessage(
              m.timerHeatmapActiveDays,
              { count: activeDaysYear },
              locale
            )}
          </Text>
        </View>

        <View style={styles.barsRow}>
          {monthlyTotals.map((item) => {
            const isFuture =
              year > today.year ||
              (year === today.year && item.month > today.month);
            const isSelected = selectedMonth.month === item.month;
            const height = isFuture
              ? 3
              : item.durationSeconds > 0
                ? Math.max(
                    8,
                    Math.round((52 * item.durationSeconds) / maxMonthDuration)
                  )
                : 3;
            const monthLabel = formatHeatmapMonthShort(
              item.month,
              locale,
              false
            );

            return (
              <Pressable
                key={item.month}
                testID={`time-heatmap-month-bar-${year}-${String(item.month).padStart(2, '0')}`}
                disabled={isFuture}
                accessibilityRole="button"
                accessibilityLabel={`${monthLabel} ${year}: ${formatWholeSecondsCompact(item.durationSeconds, locale)}`}
                accessibilityState={{
                  selected: isSelected,
                  disabled: isFuture,
                }}
                onPress={() =>
                  onSelectMonth({ year, month: item.month, day: 1 })
                }
                style={styles.barColumn}
              >
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        height,
                        backgroundColor: isSelected
                          ? theme.colors.primary
                          : item.durationSeconds > 0 && !isFuture
                            ? theme.hues.green.fill
                            : theme.colors.surfaceSunken,
                      },
                    ]}
                  />
                </View>
                <Text
                  variant="small"
                  tone={isSelected ? 'primary' : 'muted'}
                  numberOfLines={1}
                >
                  {monthLabel}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Card>
  );
}

export function MonthlyCalendarView({
  activityByDate,
  selectedMonth,
  today,
  maxDurationSeconds,
  firstDayIndex,
  locale,
  onPrevMonth,
  onNextMonth,
  onPickMonth,
  onSelectDate,
}: {
  readonly activityByDate: ReadonlyMap<string, TimeHeatmapActivityDay>;
  readonly selectedMonth: CalendarDate;
  readonly today: CalendarDate;
  readonly maxDurationSeconds: number;
  readonly firstDayIndex: FirstDayIndex;
  readonly locale: Locale;
  readonly onPrevMonth: () => void;
  readonly onNextMonth: () => void;
  readonly onPickMonth?: () => void;
  readonly onSelectDate?: (dateKey: string) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  const monthStart: CalendarDate = {
    year: selectedMonth.year,
    month: selectedMonth.month,
    day: 1,
  };
  const lastDayNum = daysInMonth(selectedMonth.year, selectedMonth.month);
  const monthEnd: CalendarDate = {
    year: selectedMonth.year,
    month: selectedMonth.month,
    day: lastDayNum,
  };

  const startSunIndex =
    isoWeekdayOfDate(monthStart.year, monthStart.month, 1) % 7;
  const endSunIndex =
    isoWeekdayOfDate(monthEnd.year, monthEnd.month, lastDayNum) % 7;
  const startOffset = (startSunIndex - firstDayIndex + 7) % 7;
  const endOffset = (firstDayIndex + 6 - endSunIndex + 7) % 7;

  const calendarStart = addCalendarDays(monthStart, -startOffset);
  const totalCells = startOffset + lastDayNum + endOffset;

  const days: CalendarDate[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    days.push(addCalendarDays(calendarStart, i));
  }

  let monthDurationSeconds = 0;
  let monthSessions = 0;
  let activeDays = 0;
  for (const day of days) {
    if (day.year !== selectedMonth.year || day.month !== selectedMonth.month) {
      continue;
    }
    const entry = activityByDate.get(formatDateKey(day));
    if (!entry) continue;
    monthDurationSeconds += entry.durationSeconds;
    monthSessions += entry.sessions;
    if (entry.durationSeconds > 0) activeDays += 1;
  }

  const baseWeekdays = [
    m.timerHeatmapSun,
    m.timerHeatmapMon,
    m.timerHeatmapTue,
    m.timerHeatmapWed,
    m.timerHeatmapThu,
    m.timerHeatmapFri,
    m.timerHeatmapSat,
  ];
  const orderedWeekdays = Array.from(
    { length: 7 },
    (_, i) => baseWeekdays[(firstDayIndex + i) % 7] ?? ''
  );

  const weeks: CalendarDate[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return (
    <Card testID="time-heatmap-calendar-view">
      <View style={{ gap: theme.space['2'] }}>
        <View style={styles.calendarHeader}>
          <IconButton
            testID="time-heatmap-prev-month"
            icon="chevron-back"
            accessibilityLabel={m.commonPrevious}
            onPress={onPrevMonth}
          />
          <Pressable
            testID="time-heatmap-month-title"
            disabled={!onPickMonth}
            accessibilityRole="button"
            accessibilityLabel={formatHeatmapMonthYear(selectedMonth, locale)}
            onPress={onPickMonth}
            style={styles.monthTitleButton}
          >
            <Text variant="ui">
              {formatHeatmapMonthYear(selectedMonth, locale)}
            </Text>
            {onPickMonth ? (
              <Ionicons
                name="chevron-down"
                size={14}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
            ) : null}
          </Pressable>
          <IconButton
            testID="time-heatmap-next-month"
            icon="chevron-forward"
            accessibilityLabel={m.commonNext}
            onPress={onNextMonth}
          />
        </View>

        <View style={styles.weekRow} testID="time-heatmap-weekday-headers">
          {orderedWeekdays.map((label, idx) => (
            <Text
              key={`${label}-${idx}`}
              variant="small"
              tone="muted"
              align="center"
              style={styles.dayCell}
            >
              {label}
            </Text>
          ))}
        </View>

        {weeks.map((week, wi) => (
          <View key={wi} style={styles.weekRow}>
            {week.map((day) => {
              const key = formatDateKey(day);
              const entry = activityByDate.get(key);
              const duration = entry?.durationSeconds ?? 0;
              const sessions = entry?.sessions ?? 0;
              const inMonth =
                day.year === selectedMonth.year &&
                day.month === selectedMonth.month;
              const isToday = compareCalendarDates(day, today) === 0;
              const bg = inMonth
                ? heatmapIntensityColor(theme, duration, maxDurationSeconds)
                : theme.colors.surfaceSunken;

              return (
                <Pressable
                  key={key}
                  testID={`time-heatmap-cal-day-${key}`}
                  disabled={!onSelectDate}
                  accessibilityRole="button"
                  accessibilityLabel={`${key}, ${formatWholeSecondsCompact(duration, locale)}, ${formatMessage(m.timerHeatmapSessions, { count: sessions }, locale)}`}
                  onPress={() => onSelectDate?.(key)}
                  style={[
                    styles.calendarDay,
                    {
                      backgroundColor: bg,
                      borderRadius: theme.radius.sm,
                      borderWidth: isToday ? 1.5 : 1,
                      borderColor: isToday
                        ? theme.colors.primary
                        : 'transparent',
                      opacity: inMonth ? 1 : 0.45,
                    },
                  ]}
                >
                  <Text
                    variant="small"
                    tone={
                      inMonth && bg === theme.colors.primary
                        ? 'onPrimary'
                        : inMonth
                          ? 'default'
                          : 'muted'
                    }
                  >
                    {String(day.day)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ))}

        <View style={styles.spreadRow}>
          <View>
            <Text variant="small" tone="muted">
              {m.timerHeatmapTotal}
            </Text>
            <Text testID="time-heatmap-month-total" variant="ui-sm">
              {formatWholeSecondsCompact(monthDurationSeconds, locale)}
            </Text>
          </View>
          <View>
            <Text variant="small" tone="muted">
              {m.timerHeatmapSessionsLabel}
            </Text>
            <Text testID="time-heatmap-month-sessions" variant="ui-sm">
              {String(monthSessions)}
            </Text>
          </View>
          <View>
            <Text variant="small" tone="muted">
              {m.timerHeatmapActiveDaysLabel}
            </Text>
            <Text testID="time-heatmap-month-active-days" variant="ui-sm">
              {String(activeDays)}
            </Text>
          </View>
        </View>
      </View>
    </Card>
  );
}

export function CompactCardsView({
  dailyActivity,
  locale,
}: {
  readonly dailyActivity: readonly TimeHeatmapActivityDay[];
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  const byMonth = new Map<
    string,
    {
      year: number;
      month: number;
      durationSeconds: number;
      sessions: number;
      activeDays: number;
    }
  >();

  for (const day of dailyActivity) {
    const parsed = parseDateKey(day.dateKey);
    if (!parsed) continue;
    const key = `${parsed.year}-${String(parsed.month).padStart(2, '0')}`;
    const existing = byMonth.get(key) ?? {
      year: parsed.year,
      month: parsed.month,
      durationSeconds: 0,
      sessions: 0,
      activeDays: 0,
    };
    const whole = Math.max(0, Math.floor(day.durationSeconds));
    existing.durationSeconds += whole;
    existing.sessions += Math.max(0, Math.floor(day.sessions));
    if (whole > 0) existing.activeDays += 1;
    byMonth.set(key, existing);
  }

  const recentKeys = Array.from(byMonth.keys())
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 4);

  if (recentKeys.length === 0) {
    return (
      <Card testID="time-heatmap-compact-empty">
        <Text variant="body-sm" tone="muted">
          {m.timerHeatmapNoActivityYet}
        </Text>
      </Card>
    );
  }

  return (
    <View style={{ gap: theme.space['2'] }} testID="time-heatmap-compact-view">
      {recentKeys.map((key) => {
        const bucket = byMonth.get(key)!;
        return (
          <Card key={key} testID={`time-heatmap-compact-card-${key}`}>
            <View style={{ gap: theme.space['1'] }}>
              <Text variant="ui">{formatHeatmapMonthYear(bucket, locale)}</Text>
              <Text variant="small" tone="muted">
                {`${m.timerHeatmapTotal}: ${formatWholeSecondsCompact(bucket.durationSeconds, locale)} · ${m.timerHeatmapSessionsLabel}: ${bucket.sessions} · ${m.timerHeatmapActiveDaysLabel}: ${bucket.activeDays}`}
              </Text>
            </View>
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  spreadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    justifyContent: 'flex-end',
  },
  barTrack: {
    height: 54,
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  barFill: {
    width: '80%',
    borderRadius: 3,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthTitleButton: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  weekRow: {
    flexDirection: 'row',
    gap: 4,
  },
  dayCell: {
    flex: 1,
  },
  calendarDay: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
