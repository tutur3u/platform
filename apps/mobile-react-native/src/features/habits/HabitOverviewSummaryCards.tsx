import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { filterSharedMemberSummaries } from './habitPeriodMetrics';
import { formatHabitCompactNumber } from './habitTemplates';
import type {
  HabitMemberSummaryDisplay,
  HabitPeriodMetricDisplay,
  HabitTeamSummaryDisplay,
} from './partsTypes';

export interface HabitOverviewSummaryCardsProps {
  currentPeriodMetrics: readonly HabitPeriodMetricDisplay[];
  memberSummaries?: readonly HabitMemberSummaryDisplay[];
  teamSummary?: HabitTeamSummaryDisplay | null;
  targetValue: number;
  isPersonalWorkspace?: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  onRetry?: () => void;
  errorDescription?: string;
  locale?: Locale;
  testID?: string;
}

export function HabitOverviewSummaryCards({
  currentPeriodMetrics,
  memberSummaries = [],
  teamSummary = null,
  targetValue,
  isPersonalWorkspace = false,
  status = 'ready',
  offline = false,
  errorBanner,
  onRetry,
  errorDescription,
  locale = 'en',
  testID = 'habit-overview-summary-cards',
}: HabitOverviewSummaryCardsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sharedMembers = useMemo(
    () => filterSharedMemberSummaries(memberSummaries, isPersonalWorkspace),
    [isPersonalWorkspace, memberSummaries]
  );

  const visibleTeam = isPersonalWorkspace ? null : teamSummary;
  const hasAnyContent =
    currentPeriodMetrics.length > 0 ||
    sharedMembers.length > 0 ||
    visibleTeam !== null;

  const isNoPermission = status === 'no-permission';

  if (status === 'ready' && !hasAnyContent && !offline && !errorBanner) {
    return null;
  }

  return (
    <View testID={testID}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasAnyContent}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.habitsNoEntries,
          errorTitle: m.habitsLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!isNoPermission ? (
          <View style={{ gap: theme.space['4'] }}>
            {currentPeriodMetrics.length > 0 ? (
              <Section
                title={m.habitsCurrentPeriodMetricsTitle}
                grouped={false}
              >
                <View style={{ gap: theme.space['2'] }}>
                  {currentPeriodMetrics.map((metric) => {
                    const periodRange = `${metric.periodStart} - ${metric.periodEnd}`;
                    const subtitle = `${formatHabitCompactNumber(metric.total)} • ${formatMessage(
                      m.habitsEntriesCountLabel,
                      { count: metric.entryCount }
                    )}`;
                    return (
                      <Card
                        key={`${metric.periodStart}-${metric.periodEnd}`}
                        testID={`${testID}-period-${metric.periodStart}`}
                      >
                        <View
                          style={[styles.rowBetween, { gap: theme.space['3'] }]}
                        >
                          <View style={styles.flex}>
                            <Text variant="ui-sm">{periodRange}</Text>
                            <Text variant="body-sm" tone="muted">
                              {subtitle}
                            </Text>
                          </View>
                          <Badge
                            label={
                              metric.success
                                ? m.habitsMetricMet
                                : m.habitsMetricPending
                            }
                            tone={metric.success ? 'green' : 'orange'}
                          />
                        </View>
                      </Card>
                    );
                  })}
                </View>
              </Section>
            ) : null}

            {sharedMembers.length > 0 ? (
              <Section title={m.habitsMemberSummariesTitle} grouped={false}>
                <View style={{ gap: theme.space['2'] }}>
                  {sharedMembers.map((summary) => (
                    <Card
                      key={summary.userId}
                      testID={`${testID}-member-${summary.userId}`}
                    >
                      <View
                        style={[styles.rowBetween, { gap: theme.space['3'] }]}
                      >
                        <View style={styles.flex}>
                          <Text variant="ui-sm" numberOfLines={1}>
                            {summary.memberLabel}
                          </Text>
                          <Text variant="body-sm" tone="muted">
                            {`${formatHabitCompactNumber(
                              summary.currentPeriodTotal
                            )} / ${formatHabitCompactNumber(targetValue)}`}
                          </Text>
                        </View>
                        <Badge
                          label={formatMessage(m.habitsStreakChip, {
                            count: summary.currentStreak,
                          })}
                          tone="orange"
                        />
                      </View>
                    </Card>
                  ))}
                </View>
              </Section>
            ) : null}

            {visibleTeam !== null ? (
              <Section title={m.habitsTeamSummaryTitle} grouped={false}>
                <View
                  testID={`${testID}-team`}
                  style={[styles.statRow, { gap: theme.space['2'] }]}
                >
                  <Card style={styles.flex} testID={`${testID}-team-members`}>
                    <Text variant="small" tone="muted" numberOfLines={2}>
                      {m.habitsTeamMembers}
                    </Text>
                    <Text variant="heading">
                      {String(visibleTeam.activeMembers)}
                    </Text>
                  </Card>
                  <Card
                    style={styles.flex}
                    testID={`${testID}-team-top-streak`}
                  >
                    <Text variant="small" tone="muted" numberOfLines={2}>
                      {m.habitsTopStreakLabel}
                    </Text>
                    <Text variant="heading">
                      {String(visibleTeam.topStreak)}
                    </Text>
                  </Card>
                  <Card style={styles.flex} testID={`${testID}-team-entries`}>
                    <Text variant="small" tone="muted" numberOfLines={2}>
                      {m.habitsEntriesLabel}
                    </Text>
                    <Text variant="heading">
                      {String(visibleTeam.totalEntries)}
                    </Text>
                  </Card>
                </View>
              </Section>
            ) : null}
          </View>
        ) : null}
      </ScreenStateGate>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
});
