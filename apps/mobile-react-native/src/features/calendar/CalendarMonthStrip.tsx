import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { getWeekStartDay } from '../../logic/calendar/ranges';
import type {
  CalendarDay,
  FirstDayIndex,
  FirstDayOfWeek,
} from '../../logic/calendar/types';
import { normalizeFirstDayOfWeek } from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarDays,
  daysInMonth,
  formatDateKey,
  isoWeekdayOfDate,
} from '../../logic/shared/zonedTime';
import { IconButton, Text, useTheme } from '../../ui';
import type { CalendarMonthStripDay } from './partsTypes';

export function buildMonthStripWeekDays(params: {
  readonly anchorDay: CalendarDay;
  readonly firstDayOfWeek: FirstDayOfWeek | FirstDayIndex;
  readonly todayDateKey?: string | null;
  readonly selectedDateKey?: string | null;
  readonly eventDateKeys?: ReadonlySet<string>;
}): readonly CalendarMonthStripDay[] {
  const {
    anchorDay,
    firstDayOfWeek,
    todayDateKey = null,
    selectedDateKey = null,
    eventDateKeys = new Set<string>(),
  } = params;
  const weekStart = getWeekStartDay(anchorDay, firstDayOfWeek);
  return Array.from({ length: 7 }, (_, offset) => {
    const day = addCalendarDays(weekStart, offset);
    const dateKey = formatDateKey(day);
    return {
      dateKey,
      dayNumber: String(day.day),
      fullDateLabel: dateKey,
      isToday: dateKey === todayDateKey,
      isSelected: dateKey === selectedDateKey,
      hasEvents: eventDateKeys.has(dateKey),
      isInFocusedMonth: day.month === anchorDay.month,
    };
  });
}

export function buildMonthStripMonthGrid(params: {
  readonly year: number;
  readonly month: number;
  readonly firstDayOfWeek: FirstDayOfWeek | FirstDayIndex;
  readonly todayDateKey?: string | null;
  readonly selectedDateKey?: string | null;
  readonly eventDateKeys?: ReadonlySet<string>;
}): readonly (CalendarMonthStripDay | null)[] {
  const {
    year,
    month,
    firstDayOfWeek,
    todayDateKey = null,
    selectedDateKey = null,
    eventDateKeys = new Set<string>(),
  } = params;
  const isoFirst = normalizeFirstDayOfWeek(firstDayOfWeek);
  const firstIso = isoWeekdayOfDate(year, month, 1);
  const leadingBlanks = (firstIso - isoFirst + 7) % 7;
  const totalDays = daysInMonth(year, month);
  const totalCells = Math.ceil((leadingBlanks + totalDays) / 7) * 7;

  return Array.from({ length: totalCells }, (_, idx) => {
    const dayNumber = idx - leadingBlanks + 1;
    if (dayNumber < 1 || dayNumber > totalDays) return null;
    const dateKey = formatDateKey({ year, month, day: dayNumber });
    return {
      dateKey,
      dayNumber: String(dayNumber),
      fullDateLabel: dateKey,
      isToday: dateKey === todayDateKey,
      isSelected: dateKey === selectedDateKey,
      hasEvents: eventDateKeys.has(dateKey),
      isInFocusedMonth: true,
    };
  });
}

export interface CalendarMonthStripProps {
  scopeKey: string;
  locale?: Locale;
  monthLabel: string;
  weekdayHeaders: readonly string[];
  weekDays: readonly CalendarMonthStripDay[];
  monthDays: readonly (CalendarMonthStripDay | null)[];
  selectedDateKey?: string | null;
  defaultExpanded?: boolean;
  /** False where the month is always shown in full. */
  collapsible?: boolean;
  disabled?: boolean;
  onSelectDate: (dateKey: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  onExpandedChange?: (expanded: boolean) => void;
}

export function CalendarMonthStrip({
  scopeKey,
  locale = 'en',
  monthLabel,
  weekdayHeaders,
  weekDays,
  monthDays,
  selectedDateKey = null,
  defaultExpanded = false,
  collapsible = true,
  disabled = false,
  onSelectDate,
  onPrevious,
  onNext,
  onExpandedChange,
}: CalendarMonthStripProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [scopeKey, defaultExpanded]);

  const monthRows = useMemo(() => {
    const rows: (CalendarMonthStripDay | null)[][] = [];
    for (let i = 0; i < monthDays.length; i += 7) {
      rows.push(monthDays.slice(i, i + 7));
    }
    return rows;
  }, [monthDays]);

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    onExpandedChange?.(next);
  };

  const renderDayCell = (day: CalendarMonthStripDay | null, key: string) => {
    if (!day) {
      return (
        <View
          key={key}
          style={[styles.dayCell, { minHeight: theme.mobile.touchTarget }]}
        />
      );
    }
    const isSelected = selectedDateKey
      ? day.dateKey === selectedDateKey
      : Boolean(day.isSelected);
    return (
      <Pressable
        key={key}
        testID={`month-strip-day-${day.dateKey}`}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={
          day.hasEvents
            ? `${day.fullDateLabel}, ${m.calendarHasEvents}`
            : day.fullDateLabel
        }
        accessibilityState={{ selected: isSelected, disabled }}
        onPress={() => onSelectDate(day.dateKey)}
        style={[styles.dayCell, { minHeight: theme.mobile.touchTarget }]}
      >
        <View
          style={[
            styles.dayCircle,
            {
              borderRadius: theme.radius.full,
              backgroundColor: isSelected
                ? theme.colors.primary
                : 'transparent',
              borderColor:
                day.isToday && !isSelected
                  ? theme.colors.primary
                  : 'transparent',
            },
          ]}
        >
          <Text
            variant="ui-sm"
            tone={
              isSelected ? 'onPrimary' : day.isToday ? 'primary' : 'default'
            }
          >
            {day.dayNumber}
          </Text>
        </View>
        <View
          testID={day.hasEvents ? `month-strip-dot-${day.dateKey}` : undefined}
          style={[
            styles.dot,
            {
              backgroundColor: day.hasEvents
                ? isSelected
                  ? theme.colors.primary
                  : theme.colors.mutedForeground
                : 'transparent',
            },
          ]}
        />
      </Pressable>
    );
  };

  return (
    <View
      testID="calendar-month-strip"
      style={[
        styles.container,
        {
          borderBottomColor: theme.colors.border,
          paddingHorizontal: theme.space['2'],
          paddingTop: theme.space['2'],
          gap: theme.space['1'],
        },
      ]}
    >
      <View style={styles.navRow}>
        <IconButton
          testID="calendar-month-strip-prev"
          icon="chevron-back"
          accessibilityLabel={m.commonPrevious}
          disabled={disabled}
          onPress={onPrevious}
        />
        <Text variant="ui-sm" align="center" style={styles.flex}>
          {monthLabel}
        </Text>
        <IconButton
          testID="calendar-month-strip-next"
          icon="chevron-forward"
          accessibilityLabel={m.commonNext}
          disabled={disabled}
          onPress={onNext}
        />
      </View>

      <View style={styles.row} testID="calendar-month-strip-weekdays">
        {weekdayHeaders.map((label, idx) => (
          <View key={`${label}-${idx}`} style={styles.weekdayCell}>
            <Text variant="label" tone="muted" align="center">
              {label}
            </Text>
          </View>
        ))}
      </View>

      {expanded ? (
        <View
          testID="calendar-month-strip-month-grid"
          style={{ gap: theme.space['0.5'] }}
        >
          {monthRows.map((row, rowIdx) => (
            <View key={`strip-row-${rowIdx}`} style={styles.row}>
              {row.map((day, colIdx) =>
                renderDayCell(
                  day,
                  day ? day.dateKey : `blank-${rowIdx}-${colIdx}`
                )
              )}
            </View>
          ))}
        </View>
      ) : (
        <View testID="calendar-month-strip-week-row" style={styles.row}>
          {weekDays.map((day) => renderDayCell(day, day.dateKey))}
        </View>
      )}

      {collapsible ? (
        <Pressable
          testID="calendar-month-strip-toggle"
          accessibilityRole="button"
          accessibilityLabel={
            expanded ? m.calendarCollapseMonth : m.calendarExpandMonth
          }
          accessibilityState={{ expanded }}
          onPress={handleToggle}
          style={[styles.handleButton, { minHeight: theme.mobile.touchTarget }]}
        >
          <View
            style={[
              styles.handleBar,
              {
                backgroundColor: theme.colors.borderStrong,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  dayCircle: {
    width: 32,
    height: 32,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  handleButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleBar: {
    width: 32,
    height: 4,
  },
});
