import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  CalendarHeaderTools,
  type CalendarHeaderToolsProps,
} from './CalendarHeaderTools';
import { MultiDayAllDayRow } from './MultiDayAllDayRow';
import { MultiDayTimelineColumn } from './MultiDayTimelineColumn';
import {
  buildUnifiedTimelineAxis,
  calculateUnifiedDayEventLayout,
  DEFAULT_HOUR_HEIGHT,
} from './scheduleLayout';
import { SyncNote } from './SyncNote';
import { ALL_VIEW_MODES, calendarViewModeTabs } from './viewModeTabs';
import type {
  CalendarAllDayEntry,
  CalendarDayColumn,
  CalendarEventItem,
  CalendarViewMode,
} from './types';

export interface CalendarMultiDayScreenProps extends CalendarHeaderToolsProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mode: 'threeDays' | 'week';
  rangeHeading: string;
  days: readonly CalendarDayColumn[];
  allDayEntries: readonly CalendarAllDayEntry[];
  hourHeight?: number;
  canManage?: boolean;
  /** The views offered as tabs. */
  viewModes?: readonly CalendarViewMode[];
  refreshing?: boolean;
  /** When the events of connected calendars were copied, in words. */
  syncNote?: string | null;
  /** What the person has to know about an event they added. */
  notice?: React.ReactNode;
  /** Reads the calendar again when the person pulls down. */
  onRefresh?: () => void;
  /** The part of the day shown first. */
  startMinutes?: number;
  onViewModeChange?: (mode: CalendarViewMode) => void;
  onPreviousRange: () => void;
  onNextRange: () => void;
  onPressToday?: () => void;
  onSelectDay: (dateKey: string) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
  onCreateAtSlot?: (dateKey: string, slotKey: string) => void;
  onCreateEvent?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const GUTTER_WIDTH = 52;
export const MIN_DAY_COLUMN_WIDTH = 112;

export type MultiDayScrollLane = 'header' | 'allDay' | 'grid';

export interface HorizontalScrollSync {
  beginDrag: (lane: MultiDayScrollLane) => void;
  sync: (
    lane: MultiDayScrollLane,
    x: number,
    scrollLane: (target: MultiDayScrollLane, x: number) => void
  ) => boolean;
  reset: () => void;
}

export function createHorizontalScrollSync(): HorizontalScrollSync {
  let activeLane: MultiDayScrollLane | null = null;
  let lastSyncedX = 0;

  return {
    beginDrag(lane) {
      activeLane = lane;
    },
    sync(lane, x, scrollLane) {
      if (activeLane !== null && activeLane !== lane) return false;
      if (Math.abs(lastSyncedX - x) < 0.5) return false;
      lastSyncedX = x;
      const lanes: readonly MultiDayScrollLane[] = ['header', 'allDay', 'grid'];
      for (const target of lanes) {
        if (target !== lane) {
          scrollLane(target, x);
        }
      }
      return true;
    },
    reset() {
      activeLane = null;
      lastSyncedX = 0;
    },
  };
}

export function CalendarMultiDayScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mode,
  rangeHeading,
  days,
  allDayEntries,
  hourHeight = DEFAULT_HOUR_HEIGHT,
  canManage = true,
  viewModes = ALL_VIEW_MODES,
  refreshing = false,
  syncNote,
  notice,
  onRefresh,
  startMinutes = 0,
  onViewModeChange,
  onPreviousRange,
  onNextRange,
  onPressToday,
  onSelectDay,
  onOpenEvent,
  onChooseCalendars,
  onSearch,
  onCreateAtSlot,
  onCreateEvent,
  onBack,
  onRetry,
  errorDescription,
}: CalendarMultiDayScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const canCreate = !isNoPermission && canManage && Boolean(onCreateEvent);
  const canCreateSlot = !isNoPermission && canManage && Boolean(onCreateAtSlot);

  const [viewportWidth, setViewportWidth] = useState(0);
  const headerScrollRef = useRef<ScrollView | null>(null);
  const allDayScrollRef = useRef<ScrollView | null>(null);
  const gridScrollRef = useRef<ScrollView | null>(null);
  const scrollSyncRef = useRef<HorizontalScrollSync | null>(null);
  if (scrollSyncRef.current === null) {
    scrollSyncRef.current = createHorizontalScrollSync();
  }

  const rangeKey = useMemo(
    () => `${mode}:${days.map((day) => day.dateKey).join(',')}`,
    [days, mode]
  );

  useEffect(() => {
    scrollSyncRef.current?.reset();
    headerScrollRef.current?.scrollTo({ x: 0, animated: false });
    allDayScrollRef.current?.scrollTo({ x: 0, animated: false });
    gridScrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [scopeKey, rangeKey]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    setViewportWidth((prev) =>
      Math.abs(prev - nextWidth) > 0.5 ? nextWidth : prev
    );
  }, []);

  const scrollLane = useCallback((target: MultiDayScrollLane, x: number) => {
    if (target === 'header') {
      headerScrollRef.current?.scrollTo({ x, animated: false });
    } else if (target === 'allDay') {
      allDayScrollRef.current?.scrollTo({ x, animated: false });
    } else {
      gridScrollRef.current?.scrollTo({ x, animated: false });
    }
  }, []);

  const syncHorizontalScroll = useCallback(
    (source: MultiDayScrollLane, x: number) => {
      scrollSyncRef.current?.sync(source, x, scrollLane);
    },
    [scrollLane]
  );

  const onHeaderScrollBeginDrag = useCallback(() => {
    scrollSyncRef.current?.beginDrag('header');
  }, []);

  const onAllDayScrollBeginDrag = useCallback(() => {
    scrollSyncRef.current?.beginDrag('allDay');
  }, []);

  const onGridScrollBeginDrag = useCallback(() => {
    scrollSyncRef.current?.beginDrag('grid');
  }, []);

  const onHeaderScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncHorizontalScroll('header', event.nativeEvent.contentOffset.x);
    },
    [syncHorizontalScroll]
  );

  const onAllDayScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncHorizontalScroll('allDay', event.nativeEvent.contentOffset.x);
    },
    [syncHorizontalScroll]
  );

  const onGridScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncHorizontalScroll('grid', event.nativeEvent.contentOffset.x);
    },
    [syncHorizontalScroll]
  );

  const availableColumnsWidth = Math.max(
    0,
    viewportWidth - theme.mobile.gutter * 2 - GUTTER_WIDTH
  );
  const dayColumnWidth = Math.max(
    MIN_DAY_COLUMN_WIDTH,
    days.length > 0 ? availableColumnsWidth / days.length : MIN_DAY_COLUMN_WIDTH
  );
  const totalColumnsWidth = dayColumnWidth * days.length;

  // A week is wider than the phone, so it opens at the selected day.
  const selectedIndex = days.findIndex(({ isSelected }) => isSelected);
  const selectedLeft = useRef(0);
  selectedLeft.current = Math.max(0, selectedIndex) * dayColumnWidth;
  const measured = viewportWidth > 0;
  useEffect(() => {
    if (!measured || selectedLeft.current === 0) return;
    for (const lane of ['header', 'allDay', 'grid'] as const) {
      scrollLane(lane, selectedLeft.current);
    }
  }, [measured, scopeKey, rangeKey, scrollLane]);

  const axis = useMemo(() => buildUnifiedTimelineAxis(days), [days]);
  const timelineHeight = (axis.totalAxisMinutes / 60) * hourHeight;

  const positionedByDay = useMemo(
    () =>
      days.map((day, index) => {
        const mapping = axis.dayMappings[index];
        if (!mapping) return [];
        return calculateUnifiedDayEventLayout(
          day.timedEvents,
          mapping,
          axis.totalAxisMinutes,
          { hourHeight }
        );
      }),
    [axis, days, hourHeight]
  );

  const modeTabs = useMemo(
    () => calendarViewModeTabs(m, viewModes),
    [m, viewModes]
  );

  return (
    <Screen
      title={m.calendarTitle}
      subtitle={isNoPermission ? undefined : rangeHeading}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            <CalendarHeaderTools
              onChooseCalendars={onChooseCalendars}
              onSearch={onSearch}
              locale={locale}
            />
            {onPressToday ? (
              <Button
                testID="calendar-multiday-today"
                label={m.calendarToday}
                size="sm"
                variant="outline"
                onPress={onPressToday}
              />
            ) : null}
            {canCreate && onCreateEvent ? (
              <IconButton
                testID="calendar-multiday-create"
                icon="add"
                variant="primary"
                accessibilityLabel={m.calendarEventCreate}
                onPress={onCreateEvent}
              />
            ) : null}
          </View>
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={days.length > 0}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateEvent : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.calendarEmpty,
          emptyActionLabel: canCreate ? m.calendarEventCreate : undefined,
          errorTitle: m.calendarLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.calendarNoPermission,
        }}
      >
        <View style={styles.flex} onLayout={handleLayout}>
          <View
            style={{
              paddingHorizontal: theme.mobile.gutter,
              paddingTop: theme.space['3'],
              paddingBottom: theme.space['2'],
              gap: theme.space['2'],
            }}
          >
            {onViewModeChange ? (
              <Tabs<CalendarViewMode>
                testID="calendar-multiday-mode-tabs"
                scrollable
                value={mode}
                onChange={onViewModeChange}
                items={modeTabs}
              />
            ) : null}
            {notice}
            <SyncNote text={syncNote} />

            <View style={[styles.navBar, { gap: theme.space['2'] }]}>
              <IconButton
                testID="calendar-multiday-prev"
                icon="chevron-back"
                variant="surface"
                accessibilityLabel={m.commonPrevious}
                onPress={onPreviousRange}
              />
              <Text variant="ui" align="center" style={styles.flex}>
                {rangeHeading}
              </Text>
              <IconButton
                testID="calendar-multiday-next"
                icon="chevron-forward"
                variant="surface"
                accessibilityLabel={m.commonNext}
                onPress={onNextRange}
              />
            </View>
          </View>

          <View
            style={[
              styles.dayHeaderRow,
              {
                paddingHorizontal: theme.mobile.gutter,
                borderBottomColor: theme.colors.border,
              },
            ]}
          >
            <View style={{ width: GUTTER_WIDTH }} accessible={false} />
            <ScrollView
              ref={headerScrollRef}
              testID="calendar-multiday-header-hscroll"
              horizontal
              showsHorizontalScrollIndicator={false}
              scrollEventThrottle={16}
              onScrollBeginDrag={onHeaderScrollBeginDrag}
              onScroll={onHeaderScroll}
              style={styles.flex}
            >
              <View style={[styles.row, { width: totalColumnsWidth }]}>
                {days.map((day) => (
                  <Pressable
                    key={day.dateKey}
                    testID={`multiday-header-${day.dateKey}`}
                    accessibilityRole="button"
                    accessibilityLabel={day.fullDateLabel}
                    accessibilityState={{ selected: Boolean(day.isSelected) }}
                    onPress={() => onSelectDay(day.dateKey)}
                    style={[
                      styles.dayHeaderCell,
                      {
                        width: dayColumnWidth,
                        minHeight: theme.mobile.touchTarget,
                      },
                    ]}
                  >
                    <Text
                      variant="label"
                      tone={day.isToday ? 'primary' : 'muted'}
                      numberOfLines={1}
                    >
                      {day.weekdayLabel}
                    </Text>
                    <View
                      style={[
                        styles.dayNumberCircle,
                        {
                          backgroundColor: day.isToday
                            ? theme.colors.primary
                            : day.isSelected
                              ? theme.colors.surface
                              : 'transparent',
                          borderColor: day.isSelected
                            ? theme.colors.primary
                            : 'transparent',
                          borderRadius: theme.radius.full,
                        },
                      ]}
                    >
                      <Text
                        variant="ui-sm"
                        tone={day.isToday ? 'onPrimary' : 'default'}
                      >
                        {day.dayNumber}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>

          <View style={{ paddingHorizontal: theme.mobile.gutter }}>
            <MultiDayAllDayRow
              scopeKey={scopeKey}
              rangeKey={rangeKey}
              columnCount={days.length}
              dayColumnWidth={dayColumnWidth}
              entries={allDayEntries}
              gutterWidth={GUTTER_WIDTH}
              locale={locale}
              scrollRef={allDayScrollRef}
              onHorizontalScrollBeginDrag={onAllDayScrollBeginDrag}
              onHorizontalScroll={onAllDayScroll}
              onOpenEvent={onOpenEvent}
            />
          </View>

          <ScrollView
            key={rangeKey}
            testID="calendar-multiday-timeline"
            contentOffset={{ x: 0, y: (startMinutes / 60) * hourHeight }}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingBottom: theme.space['6'],
            }}
          >
            <View style={[styles.timelineRow, { height: timelineHeight }]}>
              <View
                style={[styles.gutter, { width: GUTTER_WIDTH }]}
                accessible={false}
              >
                {axis.gutterSlots.map((slot) => (
                  <View
                    key={slot.token}
                    testID={`multiday-hour-label-${slot.key}`}
                    style={[
                      styles.gutterHour,
                      { top: (slot.axisStartMinute / 60) * hourHeight },
                    ]}
                  >
                    <Text
                      variant="numeric"
                      tone="muted"
                      style={styles.hourLabel}
                    >
                      {slot.label}
                    </Text>
                  </View>
                ))}
              </View>

              <ScrollView
                ref={gridScrollRef}
                testID="calendar-multiday-grid-hscroll"
                horizontal
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScrollBeginDrag={onGridScrollBeginDrag}
                onScroll={onGridScroll}
                style={styles.flex}
              >
                <View
                  style={[
                    styles.columnsContainer,
                    { width: totalColumnsWidth },
                  ]}
                >
                  {days.map((day, dayIndex) => (
                    <MultiDayTimelineColumn
                      key={day.dateKey}
                      day={day}
                      mapping={axis.dayMappings[dayIndex]}
                      positioned={positionedByDay[dayIndex] ?? []}
                      dayColumnWidth={dayColumnWidth}
                      timelineHeight={timelineHeight}
                      hourHeight={hourHeight}
                      locale={locale}
                      canCreateSlot={canCreateSlot}
                      onCreateAtSlot={onCreateAtSlot}
                      onOpenEvent={onOpenEvent}
                    />
                  ))}
                </View>
              </ScrollView>
            </View>
          </ScrollView>
        </View>
      </ScreenStateGate>
    </Screen>
  );
}

export function CalendarThreeDayScreen(
  props: Omit<CalendarMultiDayScreenProps, 'mode'>
) {
  return <CalendarMultiDayScreen {...props} mode="threeDays" />;
}

export function CalendarWeekScreen(
  props: Omit<CalendarMultiDayScreenProps, 'mode'>
) {
  return <CalendarMultiDayScreen {...props} mode="week" />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  navBar: { flexDirection: 'row', alignItems: 'center' },
  dayHeaderRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 6,
  },
  dayHeaderCell: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dayNumberCircle: {
    width: 28,
    height: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineRow: {
    flexDirection: 'row',
    position: 'relative',
  },
  gutter: {
    position: 'relative',
  },
  gutterHour: {
    position: 'absolute',
    left: 0,
    right: 6,
  },
  hourLabel: {
    textAlign: 'right',
  },
  columnsContainer: {
    flexDirection: 'row',
  },
});
