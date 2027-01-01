import React, { useMemo } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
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
import { eventTimingLabel } from './eventTiming';
import {
  calculateDayEventLayout,
  DEFAULT_HOUR_HEIGHT,
  MINUTES_PER_DAY,
} from './dayEventLayout';
import { calendarViewModeTabs } from './viewModeTabs';
import type {
  CalendarEventItem,
  CalendarTimedEvent,
  CalendarViewMode,
} from './types';

export interface CalendarDayScreenProps extends CalendarHeaderToolsProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  dateHeading: string;
  allDayEvents: readonly CalendarEventItem[];
  timedEvents: readonly CalendarTimedEvent[];
  currentMinutes?: number | null;
  hourHeight?: number;
  viewMode?: CalendarViewMode;
  /** The views offered as tabs. */
  viewModes?: readonly CalendarViewMode[];
  refreshing?: boolean;
  /** When the events of connected calendars were copied, in words. */
  syncNote?: string | null;
  /** What the person has to know about an event they added. */
  notice?: React.ReactNode;
  /** Reads the calendar again when the person pulls down. */
  onRefresh?: () => void;
  /** Identifies the shown day; a new one scrolls to `startMinutes` again. */
  dateKey?: string;
  /** The part of the day shown first. */
  startMinutes?: number;
  onViewModeChange?: (mode: CalendarViewMode) => void;
  onPreviousDay: () => void;
  onNextDay: () => void;
  onPressToday?: () => void;
  onOpenEvent: (event: CalendarEventItem) => void;
  onCreateAtHour?: (hour: number) => void;
  onCreateEvent?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const DAY_VIEW_MODES: readonly CalendarViewMode[] = ['agenda', 'day'];

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function CalendarDayScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  dateHeading,
  allDayEvents,
  timedEvents,
  currentMinutes = null,
  hourHeight = DEFAULT_HOUR_HEIGHT,
  viewMode = 'day',
  viewModes = DAY_VIEW_MODES,
  refreshing = false,
  syncNote,
  notice,
  onRefresh,
  dateKey,
  startMinutes = 0,
  onViewModeChange,
  onPreviousDay,
  onNextDay,
  onPressToday,
  onChooseCalendars,
  onSearch,
  onOpenEvent,
  onCreateAtHour,
  onCreateEvent,
  onBack,
  onRetry,
  errorDescription,
}: CalendarDayScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const positionedEvents = useMemo(
    () => calculateDayEventLayout(timedEvents, { hourHeight }),
    [timedEvents, hourHeight]
  );

  const nowTop =
    currentMinutes !== null &&
    currentMinutes >= 0 &&
    currentMinutes <= MINUTES_PER_DAY
      ? (currentMinutes / 60) * hourHeight
      : null;

  return (
    <Screen
      title={m.calendarTitle}
      subtitle={dateHeading}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
          <CalendarHeaderTools
            onChooseCalendars={onChooseCalendars}
            onSearch={onSearch}
            locale={locale}
          />
          {onPressToday ? (
            <Button
              testID="calendar-day-today"
              label={m.calendarToday}
              size="sm"
              variant="outline"
              onPress={onPressToday}
            />
          ) : null}
          {onCreateEvent ? (
            <IconButton
              testID="calendar-day-create"
              icon="add"
              variant="primary"
              accessibilityLabel={m.calendarEventCreate}
              onPress={onCreateEvent}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={allDayEvents.length > 0 || timedEvents.length > 0}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        onEmptyAction={onCreateEvent}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.calendarNoEvents,
          emptyActionLabel: m.calendarEventCreate,
          errorTitle: m.calendarLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.calendarNoPermission,
        }}
      >
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
            gap: theme.space['3'],
          }}
        >
          {onViewModeChange ? (
            <Tabs<CalendarViewMode>
              testID="calendar-day-mode-tabs"
              scrollable
              value={viewMode}
              onChange={onViewModeChange}
              items={calendarViewModeTabs(m, viewModes)}
            />
          ) : null}
          {notice}
          <SyncNote text={syncNote} />

          <View style={[styles.navBar, { gap: theme.space['2'] }]}>
            <IconButton
              testID="calendar-prev-day"
              icon="chevron-back"
              variant="surface"
              accessibilityLabel={m.calendarPreviousDay}
              onPress={onPreviousDay}
            />
            <Text variant="ui" align="center" style={styles.flex}>
              {dateHeading}
            </Text>
            <IconButton
              testID="calendar-next-day"
              icon="chevron-forward"
              variant="surface"
              accessibilityLabel={m.calendarNextDay}
              onPress={onNextDay}
            />
          </View>

          {allDayEvents.length > 0 ? (
            <View style={{ gap: theme.space['1.5'] }}>
              <Text variant="label" tone="muted">
                {m.calendarAllDay}
              </Text>
              {allDayEvents.map((event) => {
                const hue = theme.hues[event.tone ?? 'teal'];
                return (
                  <Card
                    key={event.id}
                    testID={`day-all-day-${event.id}`}
                    onPress={() => onOpenEvent(event)}
                    accessibilityLabel={`${event.title}, ${eventTimingLabel(event, m)}`}
                    style={{ backgroundColor: hue.calm, borderColor: hue.fill }}
                  >
                    <View style={styles.allDayRow}>
                      <View style={styles.flex}>
                        <Text variant="ui-sm" style={{ color: hue.ink }}>
                          {event.title}
                        </Text>
                        {event.sourceLabel ? (
                          <Text variant="small" tone="muted">
                            {event.sourceLabel}
                          </Text>
                        ) : null}
                      </View>
                      <Badge
                        label={m.calendarAllDay}
                        tone={event.tone ?? 'teal'}
                      />
                    </View>
                  </Card>
                );
              })}
            </View>
          ) : null}
        </View>

        <ScrollView
          key={dateKey}
          testID="calendar-day-timeline"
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
          <View style={[styles.timelineRow, { height: 24 * hourHeight }]}>
            <View style={styles.gutter} accessible={false}>
              {HOURS.map((hour) => (
                <View
                  key={hour}
                  style={[styles.gutterHour, { top: hour * hourHeight }]}
                >
                  <Text variant="numeric" tone="muted" style={styles.hourLabel}>
                    {formatHour(hour)}
                  </Text>
                </View>
              ))}
            </View>

            <View style={styles.canvas}>
              {HOURS.map((hour) => (
                <Pressable
                  key={hour}
                  testID={`day-slot-${hour}`}
                  disabled={!onCreateAtHour}
                  accessibilityRole={onCreateAtHour ? 'button' : 'none'}
                  accessibilityLabel={
                    onCreateAtHour
                      ? `${m.calendarEventCreate} ${formatHour(hour)}`
                      : undefined
                  }
                  onPress={
                    onCreateAtHour ? () => onCreateAtHour(hour) : undefined
                  }
                  style={[
                    styles.hourGridSlot,
                    {
                      top: hour * hourHeight,
                      height: hourHeight,
                      borderTopColor: theme.colors.border,
                    },
                  ]}
                />
              ))}

              {positionedEvents.map((item) => {
                const hue = theme.hues[item.event.tone ?? 'blue'];
                const leftPct = (item.column / item.totalColumns) * 100;
                const widthPct = (1 / item.totalColumns) * 100;
                const showTime = item.height >= 36;
                const extraTouchVertical = Math.max(
                  0,
                  Math.ceil((theme.mobile.touchTarget - item.height) / 2)
                );
                return (
                  <Pressable
                    key={item.event.id}
                    testID={`day-event-${item.event.id}`}
                    hitSlop={
                      extraTouchVertical > 0
                        ? {
                            top: extraTouchVertical,
                            bottom: extraTouchVertical,
                          }
                        : undefined
                    }
                    accessibilityRole="button"
                    accessibilityLabel={[
                      item.event.title,
                      eventTimingLabel(item.event, m),
                      item.event.location,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    onPress={() => onOpenEvent(item.event)}
                    style={[
                      styles.positionedCard,
                      {
                        top: item.top,
                        height: item.height,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        paddingRight: 2,
                        paddingBottom: 1,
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
                          paddingHorizontal: theme.space['2'],
                          paddingVertical: theme.space['0.5'],
                        },
                      ]}
                    >
                      <Text
                        variant="ui-sm"
                        numberOfLines={1}
                        style={{ color: hue.ink }}
                      >
                        {item.event.title}
                      </Text>
                      {showTime ? (
                        <Text variant="numeric" tone="muted" numberOfLines={1}>
                          {eventTimingLabel(item.event, m)}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}

              {nowTop !== null ? (
                <View
                  testID="day-now-indicator"
                  pointerEvents="none"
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
          </View>
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  navBar: { flexDirection: 'row', alignItems: 'center' },
  allDayRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timelineRow: { flexDirection: 'row', position: 'relative' },
  gutter: { width: 52, position: 'relative' },
  gutterHour: { position: 'absolute', left: 0, right: 8 },
  hourLabel: { textAlign: 'right' },
  canvas: { flex: 1, position: 'relative' },
  hourGridSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  positionedCard: { position: 'absolute' },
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
