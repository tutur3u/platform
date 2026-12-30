import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import { resolveCalendarHue } from './timelineAxis';
import type { CalendarMonthCountDay } from './partsTypes';

const MAX_DOTS = 3;

export interface CalendarMonthCountCellProps {
  day: CalendarMonthCountDay;
  locale?: Locale;
  isFirstRow?: boolean;
  isFirstColumn?: boolean;
  selected?: boolean;
  onSelectDay: (dateKey: string) => void;
}

export function CalendarMonthCountCell({
  day,
  locale = 'en',
  isFirstRow = false,
  isFirstColumn = false,
  selected,
  onSelectDay,
}: CalendarMonthCountCellProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isSelected = selected ?? Boolean(day.isSelected);
  const visibleDots = day.events.slice(0, MAX_DOTS);
  const overflow = day.events.length - visibleDots.length;
  const countLabel =
    day.events.length > 0
      ? formatMessage(
          m.calendarEventCount,
          { count: day.events.length },
          locale
        )
      : null;

  return (
    <Pressable
      testID={`month-count-day-${day.dateKey}`}
      accessibilityRole="button"
      accessibilityLabel={`${day.fullDateLabel}, ${countLabel ?? m.calendarNoEvents}`}
      accessibilityState={{ selected: isSelected }}
      onPress={() => onSelectDay(day.dateKey)}
      style={[
        styles.cell,
        {
          minHeight: 68,
          borderTopWidth: isFirstRow ? 0 : StyleSheet.hairlineWidth,
          borderLeftWidth: isFirstColumn ? 0 : StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: day.isToday
            ? theme.colors.accent
            : isSelected
              ? theme.colors.surface
              : 'transparent',
        },
      ]}
    >
      <View
        style={[
          styles.dayBadge,
          {
            backgroundColor: day.isToday ? theme.colors.primary : 'transparent',
            borderColor:
              isSelected && !day.isToday ? theme.colors.primary : 'transparent',
            borderRadius: theme.radius.full,
          },
        ]}
      >
        <Text
          variant="ui-sm"
          tone={
            day.isToday
              ? 'onPrimary'
              : day.isInFocusedMonth
                ? 'default'
                : 'muted'
          }
        >
          {day.dayNumber}
        </Text>
      </View>

      <View style={styles.footer}>
        {day.events.length > 0 ? (
          <>
            <View style={styles.dotsRow}>
              {visibleDots.map((event) => {
                const { swatch } = resolveCalendarHue(
                  theme,
                  event.tone,
                  'blue'
                );
                return (
                  <View
                    key={event.id}
                    style={[styles.dot, { backgroundColor: swatch.fill }]}
                  />
                );
              })}
              {overflow > 0 ? (
                <Text variant="numeric" tone="muted" numberOfLines={1}>
                  +{overflow}
                </Text>
              ) : null}
            </View>
            <Text
              testID={`month-count-label-${day.dateKey}`}
              variant="small"
              tone="muted"
              numberOfLines={1}
              style={!day.isInFocusedMonth ? styles.outOfMonthCount : undefined}
            >
              {countLabel}
            </Text>
          </>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cell: {
    flex: 1,
    padding: 6,
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  dayBadge: {
    width: 28,
    height: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    width: '100%',
    gap: 2,
    minHeight: 26,
    justifyContent: 'flex-end',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 10,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  outOfMonthCount: {
    opacity: 0.65,
  },
});
