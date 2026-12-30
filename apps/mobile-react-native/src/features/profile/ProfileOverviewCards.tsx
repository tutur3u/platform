import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  IconButton,
  ListRow,
  Section,
  Skeleton,
  SkeletonRows,
  Text,
  useTheme,
} from '../../ui';
import type {
  ProfileCreditsState,
  ProfileFocusTimeState,
  ProfileOverviewIdentity,
  ProfileTimelineItem,
  ProfileTimelinePreviewState,
  ProfileWorkspaceSummary,
} from './partsTypes';
import {
  formatCreditsUsage,
  formatProfileTrackedDuration,
  formatTimelineRelativeTime,
  getTimelineItemKindIcon,
  getTimelineItemKindLabel,
  getTimelineItemKindTone,
  getTrimmedTimelineTitle,
  groupTimelineItemsByDay,
  isCreditsEmpty,
  isFocusTimeEmpty,
  isTimelineItemOpenable,
  resolveProfileDisplayName,
  resolveSafeHttpsUrl,
  resolveTimelineItemRoute,
} from './profilePartsLogic';

export interface ProfileIdentityHeaderCardProps {
  profile: ProfileOverviewIdentity | null;
  loading: boolean;
  fallbackEmail?: string | null;
  locale: Locale;
  canEditProfile?: boolean;
  onEditProfile?: () => void;
}

export function ProfileIdentityHeaderCard({
  profile,
  loading,
  fallbackEmail,
  locale,
  canEditProfile = false,
  onEditProfile,
}: ProfileIdentityHeaderCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const email = profile?.email ?? fallbackEmail ?? null;
  const bio = profile?.bio?.trim() || null;
  const name = resolveProfileDisplayName(
    profile,
    fallbackEmail,
    m.profileTitle
  );
  const safeAvatarUrl = resolveSafeHttpsUrl(profile?.avatarUrl);

  return (
    <Card testID="profile-identity">
      <View style={[styles.identityRow, { gap: theme.space['3'] }]}>
        {loading ? (
          <Skeleton
            testID="profile-identity-avatar-skeleton"
            width={44}
            height={44}
            radius={22}
          />
        ) : (
          <Avatar
            testID="profile-identity-avatar"
            name={name}
            uri={safeAvatarUrl}
            size={44}
          />
        )}

        <View
          style={styles.flex}
          accessible={loading}
          accessibilityLabel={loading ? m.commonLoading : undefined}
        >
          {loading ? (
            <View style={{ gap: theme.space['1.5'] }}>
              <Skeleton width={140} height={16} radius={theme.radius.full} />
              <Skeleton width={180} height={12} radius={theme.radius.full} />
            </View>
          ) : (
            <View style={{ gap: theme.space['0.5'] }}>
              <Text variant="heading" numberOfLines={1}>
                {name}
              </Text>
              {email && email !== name ? (
                <Text variant="body-sm" tone="muted" numberOfLines={1}>
                  {email}
                </Text>
              ) : null}
              {bio ? (
                <Text
                  testID="profile-identity-bio"
                  variant="body-sm"
                  numberOfLines={2}
                  style={{ marginTop: theme.space['0.5'] }}
                >
                  {bio}
                </Text>
              ) : null}
            </View>
          )}
        </View>

        {canEditProfile && onEditProfile ? (
          <IconButton
            testID="profile-edit-identity"
            icon="pencil-outline"
            accessibilityLabel={m.settingsProfileEdit}
            onPress={onEditProfile}
          />
        ) : null}
      </View>
    </Card>
  );
}

export interface ProfileFocusTimeCardProps {
  focusTime: ProfileFocusTimeState;
  locale: Locale;
  onSeeAll?: () => void;
  onRetry?: () => void;
}

export function ProfileFocusTimeCard({
  focusTime,
  locale,
  onSeeAll,
  onRetry,
}: ProfileFocusTimeCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isLoading = focusTime.status === 'loading';
  const isError = focusTime.status === 'error';
  const stats = focusTime.stats;
  const nothingTracked = !isError && stats !== null && isFocusTimeEmpty(stats);

  if (!isError && (isLoading || stats === null || nothingTracked)) {
    const label = isLoading
      ? `${m.profileFocusTime}: ${m.commonLoading}`
      : `${m.profileFocusTime}: ${m.profileFocusTimeNone}`;
    return (
      <Card padded={false} testID="profile-focus-time">
        <ListRow
          testID="profile-focus-time-row"
          title={m.profileFocusTime}
          leadingIcon="timer-outline"
          leadingTone="blue"
          value={isLoading ? undefined : m.profileFocusTimeNone}
          trailing={
            isLoading ? (
              <Skeleton width={48} height={12} radius={theme.radius.full} />
            ) : undefined
          }
          showChevron={Boolean(onSeeAll)}
          onPress={onSeeAll}
          accessibilityLabel={label}
        />
      </Card>
    );
  }

  return (
    <Card testID="profile-focus-time">
      <View style={{ gap: theme.space['3'] }}>
        <View style={styles.sectionHeader}>
          <Text variant="ui" accessibilityRole="header">
            {m.profileFocusTime}
          </Text>
          {onSeeAll ? (
            <Button
              testID="profile-focus-time-see-all"
              label={m.homeSeeAll}
              variant="ghost"
              size="sm"
              onPress={onSeeAll}
            />
          ) : null}
        </View>

        {isError ? (
          <Banner
            testID="profile-focus-time-error"
            tone="error"
            title={focusTime.errorMessage?.trim() || m.commonSomethingWentWrong}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : (
          <View style={[styles.figuresRow, { gap: theme.space['2'] }]}>
            {(
              [
                {
                  key: 'today',
                  label: m.timerToday,
                  seconds: stats?.todayTime ?? 0,
                },
                {
                  key: 'week',
                  label: m.timerThisWeek,
                  seconds: stats?.weekTime ?? 0,
                },
                {
                  key: 'month',
                  label: m.timerThisMonth,
                  seconds: stats?.monthTime ?? 0,
                },
              ] as const
            ).map((entry) => {
              const minutes = Math.floor(Math.max(0, entry.seconds) / 60);
              const accessibilityLabel = `${entry.label}: ${formatMessage(
                m.profileTrackedMinutes,
                { minutes },
                locale
              )}`;
              return (
                <View
                  key={entry.key}
                  testID={`profile-focus-time-${entry.key}`}
                  accessible
                  accessibilityLabel={accessibilityLabel}
                  style={styles.figureCol}
                >
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {entry.label}
                  </Text>
                  <Text variant="heading" numberOfLines={1}>
                    {formatProfileTrackedDuration(entry.seconds, locale)}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </View>
    </Card>
  );
}

export interface ProfileTimelinePreviewCardProps {
  hasVerifiedPersonalWorkspace: boolean;
  timeline: ProfileTimelinePreviewState;
  locale: Locale;
  now?: Date;
  timeZone?: string;
  onSeeAll?: () => void;
  onOpenItem?: (item: ProfileTimelineItem, route: string) => void;
  onRetry?: () => void;
}

export function ProfileTimelinePreviewCard({
  hasVerifiedPersonalWorkspace,
  timeline,
  locale,
  now,
  timeZone,
  onSeeAll,
  onOpenItem,
  onRetry,
}: ProfileTimelinePreviewCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const denied = Boolean(timeline.accessDenied);
  const canOpenFull =
    hasVerifiedPersonalWorkspace && !denied && Boolean(onSeeAll);

  const previewItems = useMemo(() => {
    if (!hasVerifiedPersonalWorkspace || denied) return [];
    const groups = groupTimelineItemsByDay(timeline.items, { now, timeZone });
    const flat: ProfileTimelineItem[] = [];
    for (const group of groups) {
      for (const item of group.data) {
        flat.push(item);
        if (flat.length >= 5) return flat;
      }
    }
    return flat;
  }, [denied, hasVerifiedPersonalWorkspace, now, timeZone, timeline.items]);

  const unavailable =
    !hasVerifiedPersonalWorkspace ||
    denied ||
    timeline.status === 'error' ||
    (previewItems.length === 0 &&
      (Boolean(timeline.partial) || Boolean(timeline.limited)));

  const canRetry = hasVerifiedPersonalWorkspace && !denied && Boolean(onRetry);

  return (
    <Section
      title={m.profileTimelineTitle}
      trailing={
        canOpenFull && onSeeAll ? (
          <Button
            testID="profile-timeline-see-all"
            label={m.homeSeeAll}
            variant="ghost"
            size="sm"
            onPress={onSeeAll}
          />
        ) : undefined
      }
    >
      {hasVerifiedPersonalWorkspace &&
      !denied &&
      timeline.status === 'loading' &&
      previewItems.length === 0 ? (
        <View style={{ padding: theme.space['3'] }}>
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      ) : previewItems.length === 0 ? (
        <View
          testID="profile-timeline-preview-empty"
          style={[
            styles.inlineState,
            { padding: theme.space['4'], gap: theme.space['3'] },
          ]}
        >
          <Text variant="body-sm" tone="muted" style={styles.flex}>
            {unavailable
              ? m.profileTimelineUnavailable
              : m.profileTimelineEmpty}
          </Text>
          {unavailable && canRetry && onRetry ? (
            <Button
              testID="profile-timeline-preview-retry"
              label={m.commonRetry}
              variant="outline"
              size="sm"
              onPress={onRetry}
            />
          ) : null}
        </View>
      ) : (
        <View>
          {previewItems.map((item, idx) => {
            const kind = getTimelineItemKindLabel(item.type, locale);
            const trimmedTitle = getTrimmedTimelineTitle(item);
            const title = trimmedTitle ?? kind;
            const timeLabel = formatTimelineRelativeTime(
              item.createdAt,
              now,
              locale,
              timeZone
            );
            const route = resolveTimelineItemRoute(item);
            const openable =
              isTimelineItemOpenable(item.type) &&
              route !== null &&
              Boolean(onOpenItem);
            const accessibilityLabel = [
              title,
              title !== kind ? kind : null,
              timeLabel,
            ]
              .filter(Boolean)
              .join(', ');

            return (
              <ListRow
                key={`${item.type}:${item.id}`}
                testID={`profile-timeline-preview-${item.type}-${item.id}`}
                title={title}
                value={timeLabel}
                leadingIcon={getTimelineItemKindIcon(item.type)}
                leadingTone={getTimelineItemKindTone(item.type)}
                divider={
                  idx < previewItems.length - 1 || Boolean(timeline.partial)
                }
                accessibilityLabel={accessibilityLabel}
                onPress={
                  openable && route && onOpenItem
                    ? () => onOpenItem(item, route)
                    : undefined
                }
              />
            );
          })}
          {timeline.partial ? (
            <View style={{ padding: theme.space['3'] }}>
              <Banner
                testID="profile-timeline-preview-partial"
                tone="warning"
                title={m.profileTimelinePartial}
                actionLabel={canRetry ? m.commonRetry : undefined}
                onAction={canRetry ? onRetry : undefined}
              />
            </View>
          ) : null}
        </View>
      )}
    </Section>
  );
}

export interface ProfilePlanAndCreditsCardProps {
  credits: ProfileCreditsState;
  currentWorkspace?: ProfileWorkspaceSummary | null;
  calendarIntegrationsEnabled?: boolean;
  locale: Locale;
  timeZone?: string;
  onOpenCalendarConnections?: () => void;
  onRetryCredits?: () => void;
  onOpenWorkspaceSettings?: () => void;
}

export function ProfilePlanAndCreditsCard({
  credits,
  currentWorkspace,
  calendarIntegrationsEnabled = false,
  locale,
  timeZone,
  onOpenCalendarConnections,
  onRetryCredits,
  onOpenWorkspaceSettings,
}: ProfilePlanAndCreditsCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const tier = currentWorkspace?.tier?.trim() || null;
  const showWorkspaceTier =
    currentWorkspace !== null &&
    currentWorkspace !== undefined &&
    tier !== null &&
    tier.toUpperCase() !== 'FREE';

  const creditData = credits.credits;
  const creditsUnavailable =
    credits.status === 'error' ||
    (credits.status === 'ready' && isCreditsEmpty(creditData));

  const progressRatio =
    creditData && creditData.totalAllocated > 0
      ? Math.min(
          1,
          Math.max(0, creditData.totalUsed / creditData.totalAllocated)
        )
      : 0;

  return (
    <View style={{ gap: theme.space['4'] }}>
      {calendarIntegrationsEnabled && onOpenCalendarConnections ? (
        <Card padded={false}>
          <ListRow
            testID="profile-calendar-connections"
            title={m.calendarConnectionsTitle}
            leadingIcon="calendar-outline"
            leadingTone="blue"
            showChevron
            onPress={onOpenCalendarConnections}
          />
        </Card>
      ) : null}

      <Section title={m.assistantCreditsTitle}>
        {credits.status === 'loading' && creditData === null ? (
          <View style={{ padding: theme.space['3'] }}>
            <SkeletonRows count={2} loadingLabel={m.commonLoading} />
          </View>
        ) : creditsUnavailable || creditData === null ? (
          <View style={{ padding: theme.space['3'] }}>
            <Banner
              testID="profile-credits-error"
              tone="error"
              title={
                credits.errorMessage?.trim() || m.assistantCreditsUnavailable
              }
              actionLabel={onRetryCredits ? m.commonRetry : undefined}
              onAction={onRetryCredits}
            />
          </View>
        ) : (
          <View>
            <ListRow
              testID="profile-credits-summary"
              title={m.assistantPersonalCredits}
              subtitle={formatMessage(
                m.assistantCreditsSummary,
                {
                  remaining: Math.floor(creditData.remaining),
                  tier: creditData.tier,
                },
                locale
              )}
              divider={creditData.totalAllocated > 0}
            />
            {creditData.totalAllocated > 0 ? (
              <View
                style={{ padding: theme.space['4'], gap: theme.space['2'] }}
              >
                <View
                  testID="profile-credits-progress"
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: Math.round(progressRatio * 100),
                  }}
                  style={[
                    styles.progressTrack,
                    {
                      backgroundColor: theme.colors.surfaceSunken,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.round(progressRatio * 100)}%`,
                        backgroundColor: theme.colors.primary,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  />
                </View>
                <Text
                  testID="profile-credits-usage"
                  variant="body-sm"
                  tone="muted"
                >
                  {formatCreditsUsage(creditData, locale, timeZone)}
                </Text>
              </View>
            ) : null}
          </View>
        )}
      </Section>

      {showWorkspaceTier && currentWorkspace && tier ? (
        <Section title={m.settingsCurrentWorkspace}>
          <ListRow
            testID="profile-workspace-tier"
            title={currentWorkspace.name?.trim() || m.settingsNavWorkspace}
            leadingIcon="business-outline"
            leadingTone="blue"
            trailing={<Badge label={tier} tone="blue" />}
            showChevron={Boolean(onOpenWorkspaceSettings)}
            onPress={onOpenWorkspaceSettings}
          />
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  figuresRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  figureCol: {
    flex: 1,
    gap: 4,
  },
  inlineState: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressTrack: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
});
