import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  resolveFirstDayOfWeekIndex,
  type FirstDayOfWeekPreference,
} from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarMonths,
  getZonedParts,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import {
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatWholeSecondsCompact } from './partsHelpers';
import type { HeatmapViewMode, TimeHeatmapActivityDay } from './partsTypes';
import {
  CompactCardsView,
  MonthlyCalendarView,
  YearOverviewCard,
} from './TimeActivityHeatmapCalendarViews';
import {
  HeatmapLegendRow,
  OriginalHeatmapView,
} from './TimeActivityHeatmapOriginalView';

export interface TimeActivityHeatmapProps {
  /** Account and workspace scope key; changing it resets selected month and closes overlays. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  timeZone?: string;
  userFirstDayOfWeek?: FirstDayOfWeekPreference;
  workspaceFirstDayOfWeek?: FirstDayOfWeekPreference;
  now?: () => Date;
  dailyActivity: readonly TimeHeatmapActivityDay[];
  initialMode?: HeatmapViewMode;
  onViewModeChange?: (mode: HeatmapViewMode) => void;
  /** Called with `YYYY-MM-DD` when tapping a calendar day to open history for that day. */
  onSelectDate?: (dateKey: string) => void;
  onPickMonth?: () => void;
  onRetry?: () => void;
}

const DEFAULT_NOW = () => new Date();

const HEATMAP_MODES: readonly HeatmapViewMode[] = [
  'original',
  'hybrid',
  'calendarOnly',
  'compactCards',
] as const;

function modeLabel(
  mode: HeatmapViewMode,
  m: ReturnType<typeof getMessages>
): string {
  switch (mode) {
    case 'original':
      return m.timerHeatmapViewOriginal;
    case 'hybrid':
      return m.timerHeatmapViewHybrid;
    case 'calendarOnly':
      return m.timerHeatmapViewCalendarOnly;
    case 'compactCards':
      return m.timerHeatmapViewCompactCards;
  }
}

/**
 * Multi-mode activity heatmap matching Flutter's `ActivityHeatmap` (`activity_heatmap.dart`):
 * `original` (53-week grid), `hybrid` (year overview + monthly calendar),
 * `calendarOnly`, and `compactCards`. Durations are whole seconds.
 */
export function TimeActivityHeatmap({
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  timeZone = 'UTC',
  userFirstDayOfWeek = 'auto',
  workspaceFirstDayOfWeek = 'auto',
  now = DEFAULT_NOW,
  dailyActivity,
  initialMode = 'hybrid',
  onViewModeChange,
  onSelectDate,
  onPickMonth,
  onRetry,
}: TimeActivityHeatmapProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const todayParts = getZonedParts(now(), timeZone);
  const todayDate: CalendarDate = {
    year: todayParts.year,
    month: todayParts.month,
    day: todayParts.day,
  };

  const [viewMode, setViewMode] = useState<HeatmapViewMode>(initialMode);
  const [modeSheetOpen, setModeSheetOpen] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<CalendarDate>({
    year: todayDate.year,
    month: todayDate.month,
    day: 1,
  });

  useEffect(() => {
    setViewMode(initialMode);
    setModeSheetOpen(false);
    setSelectedMonth({
      year: todayDate.year,
      month: todayDate.month,
      day: 1,
    });
  }, [scopeKey, initialMode, todayDate.year, todayDate.month]);

  const firstDayIndex = resolveFirstDayOfWeekIndex(
    userFirstDayOfWeek,
    workspaceFirstDayOfWeek,
    locale
  );

  const { activityByDate, totalDurationSeconds, maxDurationSeconds } =
    useMemo(() => {
      const map = new Map<string, TimeHeatmapActivityDay>();
      let total = 0;
      let maxVal = 1;
      for (const day of dailyActivity) {
        const whole = Math.max(0, Math.floor(day.durationSeconds));
        const normalized: TimeHeatmapActivityDay = {
          dateKey: day.dateKey,
          durationSeconds: whole,
          sessions: Math.max(0, Math.floor(day.sessions)),
        };
        map.set(day.dateKey, normalized);
        total += whole;
        if (whole > maxVal) maxVal = whole;
      }
      return {
        activityByDate: map,
        totalDurationSeconds: total,
        maxDurationSeconds: maxVal,
      };
    }, [dailyActivity]);

  const handleSelectMode = (next: HeatmapViewMode) => {
    setViewMode(next);
    setModeSheetOpen(false);
    onViewModeChange?.(next);
  };

  const shiftMonth = (delta: number) => {
    setSelectedMonth((prev) => {
      const shifted = addCalendarMonths(prev, delta);
      return { year: shifted.year, month: shifted.month, day: 1 };
    });
  };

  const isNoPermission = status === 'no-permission';

  return (
    <View style={{ gap: theme.space['3'] }} testID="time-activity-heatmap">
      <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: theme.colors.accent,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <Ionicons
            name="calendar-outline"
            size={18}
            color={theme.colors.primary}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>

        <View style={styles.flex}>
          <Text variant="ui">{m.timerActivityHeatmap}</Text>
          {!isNoPermission && status === 'ready' ? (
            <Text testID="time-heatmap-subtitle" variant="small" tone="muted">
              {totalDurationSeconds > 0
                ? formatMessage(
                    m.timerHeatmapTrackedThisYear,
                    {
                      duration: formatWholeSecondsCompact(
                        totalDurationSeconds,
                        locale
                      ),
                    },
                    locale
                  )
                : m.timerHeatmapStartTracking}
            </Text>
          ) : null}
        </View>

        {!isNoPermission && status === 'ready' ? (
          <Pressable
            testID="time-heatmap-mode-trigger"
            accessibilityRole="button"
            accessibilityLabel={`${m.timerHeatmapViewTitle}: ${modeLabel(viewMode, m)}`}
            onPress={() => setModeSheetOpen(true)}
            style={[
              styles.modeButton,
              {
                minHeight: theme.mobile.touchTarget,
                borderRadius: theme.radius.md,
                borderColor: theme.colors.borderStrong,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <Text variant="ui-sm">{modeLabel(viewMode, m)}</Text>
            <Ionicons
              name="chevron-down"
              size={14}
              color={theme.colors.mutedForeground}
              accessible={false}
              importantForAccessibility="no"
            />
          </Pressable>
        ) : null}
      </View>

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={dailyActivity.length > 0}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        skeletonCount={3}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerHeatmapNoActivityYet,
          emptyDescription: m.timerHeatmapStartTracking,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['3'] }}>
          {viewMode === 'original' ? (
            <>
              <HeatmapLegendRow locale={locale} />
              <OriginalHeatmapView
                activityByDate={activityByDate}
                maxDurationSeconds={maxDurationSeconds}
                today={todayDate}
                locale={locale}
              />
            </>
          ) : null}

          {viewMode === 'hybrid' ? (
            <>
              <YearOverviewCard
                dailyActivity={dailyActivity}
                selectedMonth={selectedMonth}
                today={todayDate}
                locale={locale}
                onSelectMonth={(month) => setSelectedMonth(month)}
              />
              <MonthlyCalendarView
                activityByDate={activityByDate}
                selectedMonth={selectedMonth}
                today={todayDate}
                maxDurationSeconds={maxDurationSeconds}
                firstDayIndex={firstDayIndex}
                locale={locale}
                onPrevMonth={() => shiftMonth(-1)}
                onNextMonth={() => shiftMonth(1)}
                onPickMonth={onPickMonth}
                onSelectDate={onSelectDate}
              />
            </>
          ) : null}

          {viewMode === 'calendarOnly' ? (
            <MonthlyCalendarView
              activityByDate={activityByDate}
              selectedMonth={selectedMonth}
              today={todayDate}
              maxDurationSeconds={maxDurationSeconds}
              firstDayIndex={firstDayIndex}
              locale={locale}
              onPrevMonth={() => shiftMonth(-1)}
              onNextMonth={() => shiftMonth(1)}
              onPickMonth={onPickMonth}
              onSelectDate={onSelectDate}
            />
          ) : null}

          {viewMode === 'compactCards' ? (
            <CompactCardsView dailyActivity={dailyActivity} locale={locale} />
          ) : null}
        </View>
      </ScreenStateGate>

      <Sheet
        visible={modeSheetOpen && !isNoPermission}
        onClose={() => setModeSheetOpen(false)}
        title={m.timerHeatmapViewTitle}
        closeLabel={m.commonClose}
        testID="time-heatmap-mode-sheet"
      >
        <Section grouped>
          {HEATMAP_MODES.map((mode, idx) => (
            <ListRow
              key={mode}
              testID={`time-heatmap-mode-option-${mode}`}
              title={modeLabel(mode, m)}
              selected={viewMode === mode}
              divider={idx < HEATMAP_MODES.length - 1}
              trailing={
                viewMode === mode ? (
                  <Ionicons
                    name="checkmark"
                    size={18}
                    color={theme.colors.primary}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                ) : undefined
              }
              onPress={() => handleSelectMode(mode)}
            />
          ))}
        </Section>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconCircle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
});
