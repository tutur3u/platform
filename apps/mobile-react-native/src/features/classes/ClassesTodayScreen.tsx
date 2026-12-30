import React, { useEffect, useMemo, useRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  Screen,
  ScreenStateGate,
  Section,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatSessionHm,
  orderTodaySessions,
  sessionPhaseAt,
  type ClassScope,
  type ClassSession,
  type ClassSessionPhase,
} from './types';

interface SessionRowProps {
  session: ClassSession;
  locale: Locale;
  phase: ClassSessionPhase;
  untitledLabel: string;
  inProgressLabel: string;
  doneLabel: string;
  divider: boolean;
}

const ClassSessionRow = React.memo(function ClassSessionRow({
  session,
  locale,
  phase,
  untitledLabel,
  inProgressLabel,
  doneLabel,
  divider,
}: SessionRowProps) {
  const theme = useTheme();
  const done = phase === 'done';
  const groupName = session.groupName?.trim() || null;
  const sessionTitle = session.title?.trim() || null;
  const heading = groupName ?? sessionTitle ?? untitledLabel;

  const detailParts: string[] = [];
  if (groupName && sessionTitle) detailParts.push(sessionTitle);
  if (phase === 'inProgress') detailParts.push(inProgressLabel);
  if (done) detailParts.push(doneLabel);
  const detail = detailParts.join(' · ');

  const startText = formatSessionHm(session.startsAt, locale);
  const endText = formatSessionHm(session.endsAt, locale);
  const accessibilityLabel = [
    heading,
    `${startText}–${endText}`,
    detail.length > 0 ? detail : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View
      testID={`class-session-${session.id}`}
      accessible
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.row,
        {
          minHeight: theme.mobile.listRowMinHeight,
          paddingHorizontal: theme.space['4'],
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.timeColumn} accessible={false}>
        <Text
          variant="small"
          tone={done ? 'muted' : 'default'}
          style={[styles.startTime, styles.tabular]}
          testID={`class-session-start-${session.id}`}
        >
          {startText}
        </Text>
        <Text
          variant="small"
          tone="muted"
          style={styles.tabular}
          testID={`class-session-end-${session.id}`}
        >
          {endText}
        </Text>
      </View>
      <View style={styles.body}>
        <Text variant="ui" tone={done ? 'muted' : 'default'} numberOfLines={2}>
          {heading}
        </Text>
        {detail.length > 0 ? (
          <Text variant="body-sm" tone="muted" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

export interface ClassesTodayCardProps {
  status: ScreenStatus;
  canView?: boolean;
  offline?: boolean;
  staleError?: boolean;
  locale?: Locale;
  sessions: readonly ClassSession[];
  now: Date;
  scope: ClassScope;
  scopeSupported: boolean;
  onScopeChange?: (scope: ClassScope) => void;
  onRetry?: () => void;
}

/**
 * Embedded Home card for Education audience mode. Returns null when access is
 * denied so no placeholder shell leaks existence of the module.
 */
export function ClassesTodayCard({
  status,
  canView = true,
  offline = false,
  staleError = false,
  locale = 'en',
  sessions,
  now,
  scope,
  scopeSupported,
  onScopeChange,
  onRetry,
}: ClassesTodayCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const ordered = useMemo(
    () => orderTodaySessions(sessions, now),
    [now, sessions]
  );

  if (!canView || status === 'no-permission') return null;

  // Never claim "Today's classes" (mine) when the backend cannot scope by role.
  const effectiveScope: ClassScope = scopeSupported ? scope : 'all';
  const sectionTitle =
    effectiveScope === 'mine' ? m.classesTodayTitle : m.classesTodayAllTitle;

  const trailing =
    scopeSupported && onScopeChange ? (
      <Button
        label={
          scope === 'mine' ? m.classesTodayShowAll : m.classesTodayShowMine
        }
        variant="ghost"
        size="sm"
        onPress={() => onScopeChange(scope === 'mine' ? 'all' : 'mine')}
        testID="classes-scope-toggle"
      />
    ) : null;

  return (
    <Section title={sectionTitle} trailing={trailing}>
      {status === 'loading' ? (
        <View style={{ padding: theme.space['4'] }}>
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      ) : status === 'error' ? (
        offline ? (
          <EmptyState
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
            testID="classes-offline-error"
          />
        ) : (
          <ErrorState
            title={m.commonSomethingWentWrong}
            description={m.homeSectionLoadFailed}
            retryLabel={onRetry ? m.commonRetry : undefined}
            onRetry={onRetry}
            testID="classes-cold-error"
          />
        )
      ) : (
        <View>
          {offline ? (
            <View style={{ padding: theme.space['3'] }}>
              <Banner
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
                testID="classes-offline-banner"
              />
            </View>
          ) : null}
          {ordered.length === 0 ? (
            <EmptyState
              icon="calendar-outline"
              tone="blue"
              title={m.classesTodayEmpty}
              testID="classes-empty"
            />
          ) : (
            ordered.map((session, idx) => (
              <ClassSessionRow
                key={session.id}
                session={session}
                locale={locale}
                phase={sessionPhaseAt(session, now)}
                untitledLabel={m.classesUntitled}
                inProgressLabel={m.classesInProgress}
                doneLabel={m.classesDone}
                divider={idx < ordered.length - 1}
              />
            ))
          )}
          {staleError ? (
            <View style={{ padding: theme.space['3'] }}>
              <Banner
                tone="warning"
                title={m.classesTodayStale}
                description={m.homeSectionLoadFailed}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
                testID="classes-stale-banner"
              />
            </View>
          ) : null}
        </View>
      )}
    </Section>
  );
}

export interface ClassesTodayScreenProps extends ClassesTodayCardProps {
  /** Account and workspace scope key; changing it resets the scroll view and transient state. */
  scopeKey: string;
  errorBanner?: string | null;
  refreshing?: boolean;
  onRefresh?: () => void;
  onBack?: () => void;
}

export function ClassesTodayScreen({
  scopeKey,
  status,
  canView = true,
  offline = false,
  staleError = false,
  errorBanner,
  locale = 'en',
  sessions,
  now,
  scope,
  scopeSupported,
  refreshing = false,
  onRefresh,
  onScopeChange,
  onRetry,
  onBack,
}: ClassesTodayScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ y: 0, animated: false });
  }, [scopeKey]);

  const gateStatus: ScreenStatus = !canView
    ? 'no-permission'
    : status === 'empty' && staleError
      ? 'ready'
      : status;
  const title =
    gateStatus === 'no-permission'
      ? m.classesTodayTitle
      : scopeSupported && scope === 'mine'
        ? m.classesTodayTitle
        : m.classesTodayAllTitle;
  const hasSavedContent =
    sessions.length > 0 || (status === 'empty' && staleError);

  return (
    <Screen title={title} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={gateStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.classesTodayEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          ref={scrollRef}
          testID="classes-today-scroll"
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        >
          <ClassesTodayCard
            key={scopeKey}
            status="ready"
            canView={canView}
            offline={false}
            staleError={staleError}
            locale={locale}
            sessions={sessions}
            now={now}
            scope={scope}
            scopeSupported={scopeSupported}
            onScopeChange={onScopeChange}
            onRetry={onRetry}
          />
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeColumn: {
    width: 52,
    gap: 2,
  },
  startTime: {
    fontWeight: '600',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  body: {
    flex: 1,
    gap: 2,
  },
});
