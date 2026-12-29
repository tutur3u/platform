import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Section,
  SkeletonRows,
  Text,
  useTheme,
} from '../../ui';

export type ClassSessionPhase = 'inProgress' | 'upcoming' | 'done';
export type ClassesTodayAccess = 'unknown' | 'granted' | 'denied';
export type ClassesTodayScope = 'mine' | 'all';

export interface ClassSessionRow {
  id: string;
  /** Preformatted start/end times in workspace timezone from domain logic. */
  startTimeLabel: string;
  endTimeLabel: string;
  groupName?: string | null;
  title?: string | null;
  phase: ClassSessionPhase;
}

export interface ClassesTodayCardProps {
  access: ClassesTodayAccess;
  loading?: boolean;
  hasError?: boolean;
  scopeSupported?: boolean;
  scope?: ClassesTodayScope;
  /** Pre-ordered sessions (inProgress -> upcoming -> done) from domain logic. */
  sessions: readonly ClassSessionRow[] | null;
  locale?: Locale;
  onToggleScope?: (next: ClassesTodayScope) => void;
}

export function ClassesTodayCard({
  access,
  loading = false,
  hasError = false,
  scopeSupported = false,
  scope = 'mine',
  sessions,
  locale = 'en',
  onToggleScope,
}: ClassesTodayCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  // Matches Flutter Home (dashboard_page.dart): never show until server grants access.
  if (access !== 'granted') return null;

  const effectiveScope: ClassesTodayScope = scopeSupported ? scope : 'all';
  const heading =
    effectiveScope === 'mine' ? m.classesTodayTitle : m.classesTodayAllTitle;

  const showSkeleton = sessions === null && (loading || !hasError);
  const showColdError = sessions === null && !loading && hasError;

  return (
    <Section
      title={heading}
      grouped={false}
      trailing={
        scopeSupported && onToggleScope ? (
          <Button
            testID="classes-today-scope-toggle"
            label={
              effectiveScope === 'mine'
                ? m.classesTodayShowAll
                : m.classesTodayShowMine
            }
            size="sm"
            variant="ghost"
            onPress={() =>
              onToggleScope(effectiveScope === 'mine' ? 'all' : 'mine')
            }
          />
        ) : undefined
      }
    >
      <Card testID="classes-today-card">
        {showSkeleton ? (
          <SkeletonRows
            testID="classes-today-skeleton"
            count={2}
            loadingLabel={m.commonLoading}
          />
        ) : showColdError ? (
          <Banner
            testID="classes-today-cold-error"
            title={m.commonSomethingWentWrong}
            description={m.homeSectionLoadFailed}
            tone="error"
          />
        ) : (
          <View style={{ gap: theme.space['2'] }}>
            {!sessions || sessions.length === 0 ? (
              <EmptyState icon="calendar-outline" title={m.classesTodayEmpty} />
            ) : (
              sessions.map((session) => {
                const trimmedGroup = session.groupName?.trim() || null;
                const trimmedTitle = session.title?.trim() || null;
                const primaryTitle =
                  trimmedGroup ?? trimmedTitle ?? m.classesUntitled;
                const phaseText =
                  session.phase === 'inProgress'
                    ? m.classesInProgress
                    : session.phase === 'done'
                      ? m.classesDone
                      : null;
                const subtitleParts = [
                  trimmedGroup && trimmedTitle ? trimmedTitle : null,
                  phaseText,
                ].filter((part): part is string => Boolean(part));

                return (
                  <View
                    key={session.id}
                    testID={`classes-session-${session.id}`}
                    accessible
                    accessibilityLabel={[
                      primaryTitle,
                      `${session.startTimeLabel} - ${session.endTimeLabel}`,
                      ...subtitleParts,
                    ].join(', ')}
                    style={[styles.sessionRow, { gap: theme.space['3'] }]}
                  >
                    <View style={styles.timeCol}>
                      <Text
                        variant="numeric"
                        tone={session.phase === 'done' ? 'muted' : 'default'}
                      >
                        {session.startTimeLabel}
                      </Text>
                      <Text variant="small" tone="muted">
                        {session.endTimeLabel}
                      </Text>
                    </View>
                    <View style={styles.flex}>
                      <Text
                        variant="ui-sm"
                        tone={session.phase === 'done' ? 'muted' : 'default'}
                        numberOfLines={2}
                      >
                        {primaryTitle}
                      </Text>
                      {subtitleParts.length > 0 ? (
                        <Text variant="small" tone="muted" numberOfLines={1}>
                          {subtitleParts.join(' · ')}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}

            {hasError ? (
              <Banner
                testID="classes-today-stale-warning"
                title={m.classesTodayStale}
                description={m.homeSectionLoadFailed}
                tone="warning"
              />
            ) : null}
          </View>
        )}
      </Card>
    </Section>
  );
}

export interface HomeOfflineStatusCardProps {
  offline: boolean;
  /** Preformatted last-synced timestamp when matching current user & workspace, else null. */
  lastSyncedLabel: string | null;
  locale?: Locale;
}

export function HomeOfflineStatusCard({
  offline,
  lastSyncedLabel,
  locale = 'en',
}: HomeOfflineStatusCardProps) {
  const m = getMessages(locale);

  return (
    <Card testID="home-offline-status-card">
      <View style={styles.rowBetween}>
        <Text variant="small" tone="muted" style={styles.flex}>
          {lastSyncedLabel
            ? formatMessage(
                m.offlineStatusLastSynced,
                { time: lastSyncedLabel },
                locale
              )
            : m.offlineStatusNeverSynced}
        </Text>
        {offline ? (
          <Badge
            testID="home-offline-badge"
            label={
              lastSyncedLabel ? m.screenOfflineTitle : m.homeNotAvailableOffline
            }
            tone="orange"
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  timeCol: { minWidth: 52, flexShrink: 0 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
