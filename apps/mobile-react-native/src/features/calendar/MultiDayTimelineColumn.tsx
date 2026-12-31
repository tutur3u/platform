import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import {
  resolveCalendarHue,
  type DayAxisMapping,
  type PositionedDayEvent,
} from './scheduleLayout';
import type {
  CalendarDayColumn,
  CalendarEventItem,
  CalendarTimedEvent,
} from './types';

export interface MultiDayTimelineColumnProps {
  day: CalendarDayColumn;
  mapping?: DayAxisMapping;
  positioned: readonly PositionedDayEvent<CalendarTimedEvent>[];
  dayColumnWidth: number;
  timelineHeight: number;
  hourHeight: number;
  locale: Locale;
  canCreateSlot: boolean;
  onCreateAtSlot?: (dateKey: string, slotKey: string) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
}

export function MultiDayTimelineColumn({
  day,
  mapping,
  positioned,
  dayColumnWidth,
  timelineHeight,
  hourHeight,
  locale,
  canCreateSlot,
  onCreateAtSlot,
  onOpenEvent,
}: MultiDayTimelineColumnProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const nowTop =
    mapping &&
    day.isToday &&
    day.currentMinutes !== undefined &&
    day.currentMinutes !== null &&
    day.currentMinutes >= 0 &&
    day.currentMinutes <= mapping.dayDurationMinutes
      ? (mapping.mapElapsedMinute(day.currentMinutes, false) / 60) * hourHeight
      : null;

  return (
    <View
      testID={`multiday-column-${day.dateKey}`}
      style={[
        styles.dayColumn,
        {
          width: dayColumnWidth,
          height: timelineHeight,
          borderLeftColor: theme.colors.border,
        },
      ]}
    >
      {mapping?.missingAxisSlots.map((missing) => (
        <View
          key={`gap-${missing.token}`}
          testID={`multiday-dst-gap-${day.dateKey}-${missing.key}`}
          pointerEvents="none"
          style={[
            styles.hourSlot,
            {
              top: (missing.axisStartMinute / 60) * hourHeight,
              height: (missing.durationMinutes / 60) * hourHeight,
              borderTopColor: theme.colors.border,
              backgroundColor: theme.colors.surfaceSunken,
            },
          ]}
        />
      ))}

      {mapping?.slots.map(({ slot, axisStartMinute, axisDurationMinutes }) => (
        <Pressable
          key={slot.key}
          testID={`multiday-slot-${day.dateKey}-${slot.key}`}
          disabled={!canCreateSlot}
          accessibilityRole={canCreateSlot ? 'button' : 'none'}
          accessibilityLabel={
            canCreateSlot
              ? `${m.calendarEventCreate}, ${day.fullDateLabel}, ${slot.label}`
              : undefined
          }
          onPress={
            canCreateSlot && onCreateAtSlot
              ? () => onCreateAtSlot(day.dateKey, slot.key)
              : undefined
          }
          style={[
            styles.hourSlot,
            {
              top: (axisStartMinute / 60) * hourHeight,
              height: (axisDurationMinutes / 60) * hourHeight,
              borderTopColor: theme.colors.border,
              backgroundColor: slot.isDstTransition
                ? theme.colors.surface
                : 'transparent',
            },
          ]}
        />
      ))}

      {positioned.map((item) => {
        const { swatch: hue } = resolveCalendarHue(
          theme,
          item.event.tone,
          'blue'
        );
        const leftPct = (item.column / item.totalColumns) * 100;
        const widthPct = (1 / item.totalColumns) * 100;
        const renderedWidth = dayColumnWidth / item.totalColumns;
        const extraTouchVertical = Math.max(
          0,
          Math.ceil((theme.mobile.touchTarget - item.height) / 2)
        );
        const extraTouchHorizontal = Math.max(
          0,
          Math.ceil((theme.mobile.touchTarget - renderedWidth) / 2)
        );
        const hitSlop =
          extraTouchVertical > 0 || extraTouchHorizontal > 0
            ? {
                top: extraTouchVertical,
                bottom: extraTouchVertical,
                left: extraTouchHorizontal,
                right: extraTouchHorizontal,
              }
            : undefined;
        const showDuration =
          item.height >= 32 && Boolean(item.event.durationLabel);
        const showTimeRange = item.height >= (showDuration ? 50 : 32);
        const showSource = item.height >= 50 && Boolean(item.event.sourceLabel);

        return (
          <Pressable
            key={item.event.id}
            testID={`multiday-event-${item.event.id}`}
            hitSlop={hitSlop}
            accessibilityRole="button"
            accessibilityLabel={[
              item.event.title,
              item.event.timeRangeLabel,
              item.event.durationLabel,
              item.event.location,
              item.event.sourceLabel,
            ]
              .filter(Boolean)
              .join(', ')}
            onPress={() => onOpenEvent(item.event)}
            style={[
              styles.eventSlot,
              {
                top: item.top,
                height: item.height,
                left: `${leftPct}%`,
                width: `${widthPct}%`,
              },
            ]}
          >
            <View
              style={[
                styles.eventSurface,
                {
                  backgroundColor: hue.calm,
                  borderColor: hue.fill,
                  borderLeftColor: hue.ink,
                  borderRadius: theme.radius.sm,
                  paddingHorizontal: theme.space['1'],
                  paddingVertical: theme.space['0.5'],
                },
              ]}
            >
              <Text
                variant="ui-sm"
                strikeThrough={Boolean(item.event.isPast)}
                numberOfLines={1}
                style={{ color: hue.ink }}
              >
                {item.event.title}
              </Text>
              {showDuration ? (
                <Text variant="numeric" tone="muted" numberOfLines={1}>
                  {item.event.durationLabel}
                </Text>
              ) : null}
              {showTimeRange ? (
                <Text variant="numeric" tone="muted" numberOfLines={1}>
                  {item.event.timeRangeLabel}
                </Text>
              ) : null}
              {showSource ? (
                <Text variant="small" tone="muted" numberOfLines={1}>
                  {item.event.sourceLabel}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}

      {nowTop !== null ? (
        <View
          testID={`multiday-now-${day.dateKey}`}
          pointerEvents="none"
          accessibilityLabel={m.calendarNowLabel}
          style={[
            styles.nowLine,
            {
              top: nowTop,
              backgroundColor: theme.colors.destructive,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dayColumn: {
    position: 'relative',
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  hourSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  eventSlot: {
    position: 'absolute',
    paddingRight: 2,
    paddingBottom: 1,
  },
  eventSurface: {
    flex: 1,
    borderWidth: 1,
    borderLeftWidth: 3,
    overflow: 'hidden',
  },
  nowLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 2,
  },
});
