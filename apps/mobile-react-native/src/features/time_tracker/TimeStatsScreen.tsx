import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import type {
  FirstDayOfWeek,
  FirstDayOfWeekPreference,
} from '../../logic/shared/firstDayOfWeek';
import type { CalendarDate } from '../../logic/shared/zonedTime';
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Section,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { HistoryPeriodSelectorSheet } from './HistoryPeriodSelectorSheet';
import type {
  TimeStatsPeriod,
  TimeStatsScope,
  TimeStatsSessionRow,
  TimeStatsSummary,
} from './types';

export interface TimeStatsScreenProps {
  /** Account and workspace scope key; identifies the active user and workspace. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scope: TimeStatsScope;
  period: TimeStatsPeriod;
  /** Preformatted period label from domain logic (respecting configured week start). */
  periodHeading: string;
  summary: TimeStatsSummary | null;
  searchQuery?: string;
  onScopeChange: (scope: TimeStatsScope) => void;
  onPeriodChange: (period: TimeStatsPeriod) => void;
  onPreviousPeriod: () => void;
  onNextPeriod: () => void;
  /** IANA time zone for the built-in `HistoryPeriodSelectorSheet`. */
  timeZone?: string;
  /** Active period anchor date (`YYYY-MM-DD`, ISO timestamp, or `CalendarDate`). */
  anchorDate?: string | CalendarDate | null;
  /** Explicit ISO first day of week (`1` = Monday .. `7` = Sunday) for the period selector. */
  firstDayOfWeek?: FirstDayOfWeek;
  /** Optional user first-day-of-week preference when `firstDayOfWeek` is omitted. */
  userFirstDayOfWeek?: FirstDayOfWeekPreference;
  /** Optional workspace first-day-of-week preference when `firstDayOfWeek` is omitted. */
  workspaceFirstDayOfWeek?: FirstDayOfWeekPreference;
  /** Permission to open and pick from `HistoryPeriodSelectorSheet`. Defaults to `false`. */
  canSelectPeriod?: boolean;
  /** Injectable clock forwarded to `HistoryPeriodSelectorSheet`. */
  now?: () => Date;
  /** Called with the picked anchor date key (`YYYY-MM-DD`) when a period is chosen. */
  onSelectPeriodDate?: (dateKey: string) => void;
  onSearchChange?: (query: string) => void;
  onSelectSession?: (session: TimeStatsSessionRow) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function TimeStatsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scope,
  period,
  periodHeading,
  summary,
  searchQuery = '',
  onScopeChange,
  onPeriodChange,
  onPreviousPeriod,
  onNextPeriod,
  timeZone,
  anchorDate,
  firstDayOfWeek,
  userFirstDayOfWeek,
  workspaceFirstDayOfWeek,
  canSelectPeriod = false,
  now,
  onSelectPeriodDate,
  onSearchChange,
  onSelectSession,
  onBack,
  onRetry,
  errorDescription,
}: TimeStatsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [periodSheetOpen, setPeriodSheetOpen] = useState(false);

  const canOpenPeriodPicker = Boolean(
    canSelectPeriod &&
    timeZone &&
    onSelectPeriodDate &&
    status !== 'no-permission'
  );

  useEffect(() => {
    setPeriodSheetOpen(false);
  }, [scopeKey, canOpenPeriodPicker]);

  const scopeTabs = useMemo(
    () => [
      { key: 'personal' as const, label: m.timerStatsPersonal },
      { key: 'workspace' as const, label: m.timerStatsWorkspace },
    ],
    [m]
  );

  const periodTabs = useMemo(
    () => [
      { key: 'day' as const, label: m.calendarDayView },
      { key: 'week' as const, label: m.calendarWeekView },
      { key: 'month' as const, label: m.calendarMonthView },
    ],
    [m]
  );

  const heatmapBg = (level: 0 | 1 | 2 | 3 | 4): string => {
    switch (level) {
      case 0:
        return theme.colors.surfaceSunken;
      case 1:
        return theme.hues.green.calm;
      case 2:
        return theme.hues.teal.calm;
      case 3:
        return theme.hues.green.fill;
      case 4:
        return theme.colors.primary;
    }
  };

  return (
    <Screen title={m.timerStatsTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={summary !== null}
        errorBanner={errorBanner}
        emptyIcon="stats-chart-outline"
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
        {summary ? (
          <ScrollView
            key={scopeKey}
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['4'],
            }}
          >
            <Tabs<TimeStatsScope>
              testID="time-stats-scope-tabs"
              value={scope}
              onChange={onScopeChange}
              items={scopeTabs}
            />

            <Tabs<TimeStatsPeriod>
              testID="time-stats-period-tabs"
              value={period}
              onChange={onPeriodChange}
              items={periodTabs}
            />

            <View style={[styles.navRow, { gap: theme.space['2'] }]}>
              <IconButton
                testID="time-stats-prev"
                icon="chevron-back"
                variant="surface"
                accessibilityLabel={m.commonPrevious}
                onPress={onPreviousPeriod}
              />
              {canOpenPeriodPicker ? (
                <Pressable
                  testID="time-stats-period-trigger"
                  accessibilityRole="button"
                  accessibilityLabel={periodHeading}
                  onPress={() => setPeriodSheetOpen(true)}
                  style={({ pressed }) => [
                    styles.flex,
                    styles.periodTrigger,
                    {
                      minHeight: theme.mobile.touchTarget,
                      borderRadius: theme.radius.md,
                      backgroundColor: pressed
                        ? theme.colors.hover
                        : 'transparent',
                    },
                  ]}
                >
                  <Text variant="ui" align="center" numberOfLines={1}>
                    {periodHeading}
                  </Text>
                  <Ionicons
                    name="chevron-down"
                    size={16}
                    color={theme.colors.mutedForeground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                </Pressable>
              ) : (
                <Text variant="ui" align="center" style={styles.flex}>
                  {periodHeading}
                </Text>
              )}
              <IconButton
                testID="time-stats-next"
                icon="chevron-forward"
                variant="surface"
                accessibilityLabel={m.commonNext}
                onPress={onNextPeriod}
              />
            </View>

            {scope === 'workspace' && onSearchChange ? (
              <SearchField
                testID="time-stats-search"
                value={searchQuery}
                onChangeText={onSearchChange}
                placeholder={m.timerSearchSessions}
                clearLabel={m.commonClearSearch}
              />
            ) : null}

            {scope === 'workspace' ? (
              <View
                testID="time-stats-workspace-kpis"
                style={[styles.kpiGrid, { gap: theme.space['2'] }]}
              >
                <View style={styles.kpiCell}>
                  <Card testID="time-stats-ws-total-sessions">
                    <Text variant="small" tone="muted">
                      {m.timerTotalSessions}
                    </Text>
                    <Text variant="ui">
                      {summary.totalSessionsCount !== undefined &&
                      summary.totalSessionsCount !== null
                        ? String(summary.totalSessionsCount)
                        : '—'}
                    </Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card testID="time-stats-ws-active-users">
                    <Text variant="small" tone="muted">
                      {m.timerActiveUsers}
                    </Text>
                    <Text variant="ui">
                      {summary.activeUsersCount !== undefined &&
                      summary.activeUsersCount !== null
                        ? String(summary.activeUsersCount)
                        : '—'}
                    </Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card testID="time-stats-ws-total-time">
                    <Text variant="small" tone="muted">
                      {m.timerHistoryTotalTime}
                    </Text>
                    <Text variant="ui">
                      {summary.periodTotalLabel?.trim()
                        ? summary.periodTotalLabel
                        : '—'}
                    </Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card testID="time-stats-ws-running">
                    <Text variant="small" tone="muted">
                      {m.timerRunning}
                    </Text>
                    <Text variant="ui">
                      {summary.runningSessionsCount !== undefined &&
                      summary.runningSessionsCount !== null
                        ? String(summary.runningSessionsCount)
                        : '—'}
                    </Text>
                  </Card>
                </View>
              </View>
            ) : (
              <View
                testID="time-stats-personal-kpis"
                style={[styles.kpiGrid, { gap: theme.space['2'] }]}
              >
                <View style={styles.kpiCell}>
                  <Card>
                    <Text variant="small" tone="muted">
                      {m.timerToday}
                    </Text>
                    <Text variant="ui">{summary.todayLabel}</Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card>
                    <Text variant="small" tone="muted">
                      {m.timerThisWeek}
                    </Text>
                    <Text variant="ui">{summary.weekLabel}</Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card>
                    <Text variant="small" tone="muted">
                      {m.timerThisMonth}
                    </Text>
                    <Text variant="ui">{summary.monthLabel}</Text>
                  </Card>
                </View>
                <View style={styles.kpiCell}>
                  <Card>
                    <Text variant="small" tone="muted">
                      {m.timerStreak}
                    </Text>
                    <Text variant="ui">{summary.streakLabel}</Text>
                  </Card>
                </View>
              </View>
            )}

            <Card testID="time-stats-period-summary">
              <View style={[styles.summaryRow, { gap: theme.space['2'] }]}>
                <View style={styles.flex}>
                  <Text variant="small" tone="muted">
                    {m.timerHistoryTotalTime}
                  </Text>
                  <Text variant="ui">
                    {summary.periodTotalLabel?.trim()
                      ? summary.periodTotalLabel
                      : '—'}
                  </Text>
                </View>
                {summary.periodBreakLabel ? (
                  <View>
                    <Text variant="small" tone="muted">
                      {m.timerBreakDuration}
                    </Text>
                    <Text variant="numeric" tone="muted">
                      {summary.periodBreakLabel}
                    </Text>
                  </View>
                ) : null}
                {summary.totalSessionsCount !== undefined &&
                summary.totalSessionsCount !== null ? (
                  <View>
                    <Text variant="small" tone="muted">
                      {m.timerTotalSessions}
                    </Text>
                    <Text variant="numeric">
                      {String(summary.totalSessionsCount)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Card>

            {summary.heatmapDays && summary.heatmapDays.length > 0 ? (
              <Section
                title={m.timerActivityHeatmap}
                description={summary.trackedThisYearLabel ?? undefined}
              >
                <Card testID="time-stats-heatmap">
                  <View style={[styles.heatmapWrap, { gap: 4 }]}>
                    {summary.heatmapDays.map((day) => (
                      <View
                        key={day.dateKey}
                        testID={`time-stats-heatmap-day-${day.dateKey}`}
                        accessibilityLabel={`${day.label}: ${day.durationLabel}`}
                        style={[
                          styles.heatmapCell,
                          {
                            backgroundColor: heatmapBg(day.level),
                            borderRadius: theme.radius.sm,
                          },
                        ]}
                      />
                    ))}
                  </View>
                  <View
                    style={[styles.legendRow, { marginTop: theme.space['2'] }]}
                  >
                    <Text variant="small" tone="muted">
                      {m.timerHeatmapLegendLess}
                    </Text>
                    <Text variant="small" tone="muted">
                      {m.timerHeatmapLegendMore}
                    </Text>
                  </View>
                </Card>
              </Section>
            ) : null}

            <Section title={m.timerHistoryOverview} grouped>
              {summary.sessions.length === 0 ? (
                <EmptyState
                  icon="time-outline"
                  title={m.timerHistoryNoSessionsForPeriod}
                />
              ) : (
                summary.sessions.map((row, idx) => (
                  <ListRow
                    key={row.id}
                    testID={`time-stats-session-${row.id}`}
                    title={row.title}
                    subtitle={[
                      row.userName,
                      row.timeRangeLabel,
                      row.breakDurationLabel
                        ? `${m.timerBreakDuration}: ${row.breakDurationLabel}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    value={row.durationLabel}
                    trailing={
                      row.categoryName ? (
                        <Badge
                          label={row.categoryName}
                          tone={row.categoryTone ?? 'blue'}
                        />
                      ) : undefined
                    }
                    divider={idx < summary.sessions.length - 1}
                    onPress={
                      onSelectSession ? () => onSelectSession(row) : undefined
                    }
                  />
                ))
              )}
            </Section>
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      {timeZone && onSelectPeriodDate ? (
        <HistoryPeriodSelectorSheet
          scopeKey={scopeKey}
          visible={periodSheetOpen && canOpenPeriodPicker}
          viewMode={period}
          timeZone={timeZone}
          initialAnchorDate={anchorDate}
          firstDayOfWeek={firstDayOfWeek}
          userFirstDayOfWeek={userFirstDayOfWeek}
          workspaceFirstDayOfWeek={workspaceFirstDayOfWeek}
          canSelectPeriod={canSelectPeriod}
          locale={locale}
          now={now}
          onSelect={onSelectPeriodDate}
          onClose={() => setPeriodSheetOpen(false)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  navRow: { flexDirection: 'row', alignItems: 'center' },
  periodTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  kpiCell: { width: '48%', flexGrow: 1 },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heatmapWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  heatmapCell: { width: 16, height: 16 },
  legendRow: { flexDirection: 'row', justifyContent: 'space-between' },
});
