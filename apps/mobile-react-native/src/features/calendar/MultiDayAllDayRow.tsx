import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Text, useTheme } from '../../ui';
import { calculateAllDayLayout, resolveCalendarHue } from './scheduleLayout';
import type { CalendarAllDayEntry, CalendarEventItem } from './types';

export interface MultiDayAllDayRowProps {
  scopeKey: string;
  rangeKey?: string;
  columnCount: number;
  dayColumnWidth?: number;
  entries: readonly CalendarAllDayEntry[];
  gutterWidth: number;
  locale?: Locale;
  maxCollapsedRows?: number;
  scrollRef?: React.RefObject<ScrollView | null>;
  onHorizontalScrollBeginDrag?: () => void;
  onHorizontalScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
}

const ROW_HEIGHT = 44;

export function MultiDayAllDayRow({
  scopeKey,
  rangeKey = '',
  columnCount,
  dayColumnWidth,
  entries,
  gutterWidth,
  locale = 'en',
  maxCollapsedRows = 2,
  scrollRef,
  onHorizontalScrollBeginDrag,
  onHorizontalScroll,
  onOpenEvent,
}: MultiDayAllDayRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [scopeKey, rangeKey]);

  const layout = useMemo(
    () => calculateAllDayLayout(columnCount, entries),
    [columnCount, entries]
  );

  if (layout.rowCount === 0) return null;

  const hasOverflow = layout.rowCount > maxCollapsedRows;
  const visibleRows = expanded
    ? layout.rowCount
    : Math.min(layout.rowCount, maxCollapsedRows);
  const visibleSpans = layout.spans.filter((span) => span.row < visibleRows);
  const gridHeight = visibleRows * ROW_HEIGHT;
  const useFixedColumns = dayColumnWidth !== undefined && dayColumnWidth > 0;
  const totalGridWidth = useFixedColumns
    ? columnCount * dayColumnWidth
    : undefined;

  const spansContent = (
    <View
      style={[
        styles.grid,
        {
          height: gridHeight,
          ...(totalGridWidth !== undefined
            ? { width: totalGridWidth }
            : styles.flex),
        },
      ]}
    >
      {visibleSpans.map((span) => {
        const { entry } = span;
        const { swatch: hue } = resolveCalendarHue(
          theme,
          entry.event.tone,
          'teal'
        );
        const positionStyle = useFixedColumns
          ? {
              left: entry.startDayIndex * dayColumnWidth,
              width: span.spanColumns * dayColumnWidth,
            }
          : {
              left: `${(entry.startDayIndex / columnCount) * 100}%` as const,
              width: `${(span.spanColumns / columnCount) * 100}%` as const,
            };

        return (
          <Pressable
            key={
              span.mergedEventIds
                ? span.mergedEventIds.join('+')
                : entry.event.id
            }
            testID={`all-day-span-${entry.event.id}`}
            accessibilityRole="button"
            accessibilityLabel={[
              entry.event.title,
              m.calendarAllDay,
              span.isMerged ? undefined : entry.event.durationLabel,
              entry.event.sourceLabel,
            ]
              .filter(Boolean)
              .join(', ')}
            onPress={(pressEvent) => {
              if (
                span.isMerged &&
                span.mergedEvents &&
                span.mergedEvents.length > 0 &&
                useFixedColumns &&
                dayColumnWidth > 0
              ) {
                const locationX = pressEvent?.nativeEvent?.locationX;
                if (
                  typeof locationX === 'number' &&
                  Number.isFinite(locationX)
                ) {
                  const colOffset = Math.max(
                    0,
                    Math.min(
                      span.mergedEvents.length - 1,
                      Math.floor(locationX / dayColumnWidth)
                    )
                  );
                  const tappedEvent = span.mergedEvents[colOffset];
                  if (tappedEvent) {
                    onOpenEvent(tappedEvent);
                    return;
                  }
                }
              }
              onOpenEvent(entry.event);
            }}
            style={[
              styles.spanSlot,
              {
                top: span.row * ROW_HEIGHT,
                height: ROW_HEIGHT,
              },
              positionStyle,
            ]}
          >
            <View
              style={[
                styles.pill,
                {
                  backgroundColor: hue.calm,
                  borderColor: hue.fill,
                  borderTopLeftRadius: entry.continuesBefore
                    ? 2
                    : theme.radius.sm,
                  borderBottomLeftRadius: entry.continuesBefore
                    ? 2
                    : theme.radius.sm,
                  borderTopRightRadius: entry.continuesAfter
                    ? 2
                    : theme.radius.sm,
                  borderBottomRightRadius: entry.continuesAfter
                    ? 2
                    : theme.radius.sm,
                  paddingHorizontal: theme.space['2'],
                },
              ]}
            >
              <Text
                variant="ui-sm"
                numberOfLines={1}
                style={{ color: hue.ink }}
              >
                {entry.event.title}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View
      testID="calendar-all-day-row"
      style={[
        styles.container,
        {
          borderBottomColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
        },
      ]}
    >
      <View style={[styles.rowContent, { minHeight: gridHeight }]}>
        <View style={[styles.gutter, { width: gutterWidth }]}>
          <Text
            variant="label"
            tone="muted"
            numberOfLines={2}
            style={styles.gutterLabel}
          >
            {m.calendarAllDay}
          </Text>
        </View>

        {useFixedColumns ? (
          <ScrollView
            ref={scrollRef}
            testID="calendar-all-day-hscroll"
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScrollBeginDrag={onHorizontalScrollBeginDrag}
            onScroll={onHorizontalScroll}
            style={styles.flex}
          >
            {spansContent}
          </ScrollView>
        ) : (
          spansContent
        )}
      </View>

      {hasOverflow ? (
        <View style={[styles.toggleRow, { paddingLeft: gutterWidth }]}>
          <Button
            testID="calendar-all-day-toggle"
            label={expanded ? m.commonShowLess : m.commonShowMore}
            size="sm"
            variant="ghost"
            onPress={() => setExpanded((prev) => !prev)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4,
  },
  rowContent: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  gutter: {
    justifyContent: 'center',
    paddingRight: 8,
  },
  gutterLabel: {
    textAlign: 'right',
  },
  grid: {
    position: 'relative',
  },
  spanSlot: {
    position: 'absolute',
    justifyContent: 'center',
    paddingHorizontal: 2,
    paddingVertical: 4,
  },
  pill: {
    flex: 1,
    justifyContent: 'center',
    borderWidth: 1,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
});
