import React, { useEffect, useMemo, useRef } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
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
import { SyncNote } from './SyncNote';
import { resolveCalendarHue } from './scheduleLayout';
import { eventTimingLabel } from './eventTiming';
import { ALL_VIEW_MODES, calendarViewModeTabs } from './viewModeTabs';
import type {
  CalendarEventItem,
  CalendarMonthDay,
  CalendarViewMode,
} from './types';

export interface CalendarMonthScreenProps extends CalendarHeaderToolsProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  monthHeading: string;
  /** 7 weekday labels already ordered by the user's configured week start. */
  weekdayHeaders: readonly string[];
  /** 42 calendar cells (6 rows x 7 columns) produced by domain logic. */
  days: readonly CalendarMonthDay[];
  selectedDateKey?: string | null;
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
  onViewModeChange?: (mode: CalendarViewMode) => void;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onPressToday?: () => void;
  onSelectDay: (dateKey: string) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
  onCreateEvent?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const MAX_DOTS = 3;

export function CalendarMonthScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  monthHeading,
  weekdayHeaders,
  days,
  selectedDateKey,
  canManage = true,
  viewModes = ALL_VIEW_MODES,
  refreshing = false,
  syncNote,
  notice,
  onRefresh,
  onViewModeChange,
  onPreviousMonth,
  onNextMonth,
  onPressToday,
  onSelectDay,
  onChooseCalendars,
  onSearch,
  onOpenEvent,
  onCreateEvent,
  onBack,
  onRetry,
  errorDescription,
}: CalendarMonthScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const canCreate = !isNoPermission && canManage && Boolean(onCreateEvent);
  const scrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [scopeKey]);

  const weeks = useMemo(() => {
    const rows: CalendarMonthDay[][] = [];
    for (let i = 0; i < days.length; i += 7) {
      rows.push(days.slice(i, i + 7));
    }
    return rows;
  }, [days]);

  const selectedDay = useMemo(
    () =>
      days.find((day) =>
        selectedDateKey ? day.dateKey === selectedDateKey : day.isSelected
      ) ?? null,
    [days, selectedDateKey]
  );

  const selectedDayEvents = useMemo(() => {
    if (!selectedDay) return [];
    return [...selectedDay.events].sort((a, b) => {
      if (a.isAllDay && !b.isAllDay) return -1;
      if (!a.isAllDay && b.isAllDay) return 1;
      return 0;
    });
  }, [selectedDay]);

  const modeTabs = useMemo(
    () => calendarViewModeTabs(m, viewModes),
    [m, viewModes]
  );

  return (
    <Screen
      title={m.calendarTitle}
      subtitle={isNoPermission ? undefined : monthHeading}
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
                testID="calendar-month-today"
                label={m.calendarToday}
                size="sm"
                variant="outline"
                onPress={onPressToday}
              />
            ) : null}
            {canCreate && onCreateEvent ? (
              <IconButton
                testID="calendar-month-create"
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
        <ScrollView
          ref={scrollRef}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['6'],
            gap: theme.space['3'],
          }}
        >
          {onViewModeChange ? (
            <Tabs<CalendarViewMode>
              testID="calendar-month-mode-tabs"
              scrollable
              value="month"
              onChange={onViewModeChange}
              items={modeTabs}
            />
          ) : null}
          {notice}
          <SyncNote text={syncNote} />

          <View style={[styles.navBar, { gap: theme.space['2'] }]}>
            <IconButton
              testID="calendar-month-prev"
              icon="chevron-back"
              variant="surface"
              accessibilityLabel={m.commonPrevious}
              onPress={onPreviousMonth}
            />
            <Text variant="ui" align="center" style={styles.flex}>
              {monthHeading}
            </Text>
            <IconButton
              testID="calendar-month-next"
              icon="chevron-forward"
              variant="surface"
              accessibilityLabel={m.commonNext}
              onPress={onNextMonth}
            />
          </View>

          <View style={styles.weekdayRow} testID="calendar-month-weekdays">
            {weekdayHeaders.map((label, idx) => (
              <View key={`${label}-${idx}`} style={styles.weekdayCell}>
                <Text variant="label" tone="muted" align="center">
                  {label}
                </Text>
              </View>
            ))}
          </View>

          <View
            style={[
              styles.gridContainer,
              {
                borderColor: theme.colors.border,
                borderRadius: theme.radius.md,
              },
            ]}
          >
            {weeks.map((week, rowIdx) => (
              <View key={`week-${rowIdx}`} style={styles.weekRow}>
                {week.map((day, colIdx) => {
                  const visibleDots = day.events.slice(0, MAX_DOTS);
                  const overflow = day.events.length - visibleDots.length;
                  const countText =
                    day.events.length > 0
                      ? formatMessage(
                          m.calendarEventCount,
                          { count: day.events.length },
                          locale
                        )
                      : m.calendarNoEvents;
                  const isSelected = selectedDateKey
                    ? day.dateKey === selectedDateKey
                    : Boolean(day.isSelected);

                  return (
                    <Pressable
                      key={day.dateKey}
                      testID={`month-day-${day.dateKey}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${day.fullDateLabel}, ${countText}`}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => onSelectDay(day.dateKey)}
                      style={[
                        styles.dayCell,
                        {
                          minHeight: 56,
                          borderTopWidth:
                            rowIdx === 0 ? 0 : StyleSheet.hairlineWidth,
                          borderLeftWidth:
                            colIdx === 0 ? 0 : StyleSheet.hairlineWidth,
                          borderColor: theme.colors.border,
                          backgroundColor: isSelected
                            ? theme.colors.surface
                            : 'transparent',
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.dayBadge,
                          {
                            backgroundColor: day.isToday
                              ? theme.colors.primary
                              : 'transparent',
                            borderColor: isSelected
                              ? theme.colors.primary
                              : 'transparent',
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
                              style={[
                                styles.dot,
                                { backgroundColor: swatch.fill },
                              ]}
                            />
                          );
                        })}
                        {overflow > 0 ? (
                          <Text
                            variant="numeric"
                            tone="muted"
                            numberOfLines={1}
                          >
                            +{overflow}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>

          {selectedDay ? (
            <View
              testID="calendar-month-selected-events"
              style={{ gap: theme.space['2'] }}
            >
              <Text variant="ui" tone="default">
                {selectedDay.fullDateLabel}
              </Text>
              {selectedDayEvents.length === 0 ? (
                <EmptyState
                  icon="calendar-outline"
                  title={m.calendarNoEvents}
                  actionLabel={canCreate ? m.calendarEventCreate : undefined}
                  onAction={canCreate ? onCreateEvent : undefined}
                />
              ) : (
                selectedDayEvents.map((event) => {
                  const { swatch: hue } = resolveCalendarHue(
                    theme,
                    event.tone,
                    'blue'
                  );
                  const { tone: badgeTone } = resolveCalendarHue(
                    theme,
                    event.tone,
                    'teal'
                  );
                  const timingLabel = eventTimingLabel(event, m);

                  return (
                    <Card
                      key={event.id}
                      testID={`month-event-${event.id}`}
                      onPress={() => onOpenEvent(event)}
                      accessibilityLabel={[
                        event.title,
                        timingLabel,
                        event.location,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    >
                      <View
                        style={[styles.eventRow, { gap: theme.space['2'] }]}
                      >
                        <View
                          style={[
                            styles.accentBar,
                            {
                              backgroundColor: hue.fill,
                              borderRadius: theme.radius.full,
                            },
                          ]}
                        />
                        <View style={styles.flex}>
                          <Text
                            variant="ui-sm"
                            strikeThrough={Boolean(event.isPast)}
                            numberOfLines={1}
                          >
                            {event.title}
                          </Text>
                          <Text variant="small" tone="muted" numberOfLines={1}>
                            {timingLabel}
                          </Text>
                        </View>
                        {event.isAllDay ? (
                          <Badge label={m.calendarAllDay} tone={badgeTone} />
                        ) : null}
                      </View>
                    </Card>
                  );
                })
              )}
            </View>
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  navBar: { flexDirection: 'row', alignItems: 'center' },
  weekdayRow: { flexDirection: 'row' },
  weekdayCell: { flex: 1, alignItems: 'center', paddingVertical: 4 },
  gridContainer: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  weekRow: { flexDirection: 'row' },
  dayCell: {
    flex: 1,
    padding: 6,
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  dayBadge: {
    width: 26,
    height: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 12,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  accentBar: {
    width: 4,
    alignSelf: 'stretch',
    minHeight: 28,
  },
});
