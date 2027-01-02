import React, { useMemo } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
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
import { AgendaEventCard } from './AgendaEventCard';
import { ALL_VIEW_MODES, calendarViewModeTabs } from './viewModeTabs';
import type {
  CalendarAgendaDay,
  CalendarEventItem,
  CalendarViewMode,
} from './types';

export interface CalendarAgendaScreenProps extends CalendarHeaderToolsProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  days: readonly CalendarAgendaDay[];
  /** Today's YYYY-MM-DD key from calendar logic; pass alongside `nowTimeLabel` to anchor the standalone "Now" marker when today has no events. */
  todayDateKey?: string | null;
  /** Formatted current time label from calendar logic for the standalone "Now" marker when today has no events. */
  nowTimeLabel?: string | null;
  /** Alias for `nowTimeLabel` retained for callers passing a standalone label directly. */
  standaloneNowLabel?: string | null;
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
  canManage?: boolean;
  onViewModeChange?: (mode: CalendarViewMode) => void;
  onSelectDay: (dateKey: string) => void;
  onOpenEvent: (event: CalendarEventItem) => void;
  onPressToday?: () => void;
  onCreateEvent?: () => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

type AgendaRow =
  | { kind: 'event'; key: string; event: CalendarEventItem }
  | { kind: 'now'; key: string; timeLabel: string };

interface AgendaSection {
  day: CalendarAgendaDay | null;
  data: readonly AgendaRow[];
}

export function CalendarAgendaScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  days,
  todayDateKey = null,
  nowTimeLabel = null,
  standaloneNowLabel = null,
  viewMode = 'agenda',
  viewModes = ALL_VIEW_MODES,
  refreshing = false,
  syncNote,
  notice,
  onRefresh,
  canManage = true,
  onViewModeChange,
  onSelectDay,
  onChooseCalendars,
  onSearch,
  onOpenEvent,
  onPressToday,
  onCreateEvent,
  hasMore = false,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: CalendarAgendaScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const canCreate = !isNoPermission && canManage && Boolean(onCreateEvent);
  const effectiveNowLabel = nowTimeLabel ?? standaloneNowLabel;

  const modeTabs = useMemo(
    () => calendarViewModeTabs(m, viewModes),
    [m, viewModes]
  );

  const sections = useMemo<readonly AgendaSection[]>(() => {
    let insertedNow = false;
    const mapped: AgendaSection[] = days.map((day) => {
      const sortedEvents = [...day.events].sort((a, b) => {
        if (a.isAllDay && !b.isAllDay) return -1;
        if (!a.isAllDay && b.isAllDay) return 1;
        return 0;
      });

      const rows: AgendaRow[] = [];
      let insertedInDay = false;
      const dayNowLabel = day.nowTimeLabel ?? effectiveNowLabel;

      for (const event of sortedEvents) {
        if (
          day.isToday &&
          dayNowLabel &&
          !insertedInDay &&
          !event.isAllDay &&
          !event.isPast
        ) {
          rows.push({
            kind: 'now',
            key: `${day.dateKey}:now`,
            timeLabel: dayNowLabel,
          });
          insertedInDay = true;
          insertedNow = true;
        }
        rows.push({ kind: 'event', key: `${day.dateKey}:${event.id}`, event });
      }
      if (day.isToday && dayNowLabel && !insertedInDay) {
        rows.push({
          kind: 'now',
          key: `${day.dateKey}:now`,
          timeLabel: dayNowLabel,
        });
        insertedNow = true;
      }
      return { day, data: rows };
    });

    if (!insertedNow && effectiveNowLabel && mapped.length > 0) {
      const firstFutureIdx = todayDateKey
        ? mapped.findIndex(
            (sec) => sec.day !== null && sec.day.dateKey >= todayDateKey
          )
        : mapped.findIndex(
            (sec) =>
              sec.day !== null && sec.day.events.some((event) => !event.isPast)
          );
      if (firstFutureIdx >= 0) {
        mapped.splice(firstFutureIdx, 0, {
          day: null,
          data: [
            {
              kind: 'now',
              key: 'standalone:now',
              timeLabel: effectiveNowLabel,
            },
          ],
        });
      }
    }

    return mapped;
  }, [days, effectiveNowLabel, todayDateKey]);

  return (
    <Screen
      title={m.calendarTitle}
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
                testID="calendar-agenda-today"
                label={m.calendarToday}
                size="sm"
                variant="outline"
                onPress={onPressToday}
              />
            ) : null}
            {canCreate && onCreateEvent ? (
              <IconButton
                testID="calendar-agenda-create"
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
          emptyTitle: m.calendarAgendaEmpty,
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
        <SectionList<AgendaRow, AgendaSection>
          key={scopeKey}
          sections={sections}
          keyExtractor={(item) => item.key}
          stickySectionHeadersEnabled={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            onViewModeChange ? (
              <View
                style={{
                  marginBottom: theme.space['2'],
                  gap: theme.space['2'],
                }}
              >
                <Tabs<CalendarViewMode>
                  testID="calendar-mode-tabs"
                  scrollable
                  value={viewMode}
                  onChange={onViewModeChange}
                  items={modeTabs}
                />
                {notice}
                <SyncNote text={syncNote} />
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title={m.calendarAgendaEmpty}
              actionLabel={canCreate ? m.calendarEventCreate : undefined}
              onAction={canCreate ? onCreateEvent : undefined}
            />
          }
          renderSectionHeader={({ section }) => {
            const { day } = section;
            if (!day) return null;
            return (
              <Pressable
                testID={`agenda-day-${day.dateKey}`}
                accessibilityRole="button"
                accessibilityLabel={`${day.label}, ${day.dateSubtitle}`}
                onPress={() => onSelectDay(day.dateKey)}
                style={[
                  styles.dayHeader,
                  {
                    minHeight: theme.mobile.touchTarget,
                    gap: theme.space['3'],
                  },
                ]}
              >
                <View
                  style={[
                    styles.dayCircle,
                    {
                      backgroundColor: day.isToday
                        ? theme.colors.primary
                        : theme.colors.surface,
                      borderColor: day.isToday
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <Text
                    variant="ui"
                    tone={day.isToday ? 'onPrimary' : 'default'}
                  >
                    {day.dayNumber}
                  </Text>
                </View>
                <View style={styles.flex}>
                  <Text variant="ui" tone={day.isToday ? 'primary' : 'default'}>
                    {day.label}
                  </Text>
                  <Text variant="small" tone="muted">
                    {day.dateSubtitle}
                  </Text>
                </View>
              </Pressable>
            );
          }}
          renderItem={({ item }) => {
            if (item.kind === 'now') {
              return (
                <View
                  testID="agenda-now-indicator"
                  accessibilityLabel={`${m.calendarNowLabel}, ${item.timeLabel}`}
                  style={[styles.nowRow, { gap: theme.space['2'] }]}
                >
                  <View
                    style={[
                      styles.nowDot,
                      { backgroundColor: theme.colors.destructive },
                    ]}
                  />
                  <View
                    style={[
                      styles.nowLine,
                      { backgroundColor: theme.colors.destructive },
                    ]}
                  />
                  <Text variant="numeric" tone="destructive">
                    {item.timeLabel}
                  </Text>
                </View>
              );
            }
            return (
              <AgendaEventCard
                event={item.event}
                locale={locale}
                onPress={() => onOpenEvent(item.event)}
              />
            );
          }}
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <View style={{ marginTop: theme.space['3'] }}>
                <Button
                  testID="calendar-agenda-load-more"
                  label={m.commonLoadMore}
                  variant="outline"
                  onPress={onLoadMore}
                  fullWidth
                />
              </View>
            ) : null
          }
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  dayHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  dayCircle: {
    width: 38,
    height: 38,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  nowDot: { width: 8, height: 8, borderRadius: 4 },
  nowLine: { flex: 1, height: 1.5 },
});
