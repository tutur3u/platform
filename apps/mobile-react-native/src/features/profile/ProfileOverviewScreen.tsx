import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type IconName,
  type ScreenStatus,
  type SorbetHueName,
} from '../../ui';
import type {
  ProfileActionResult,
  ProfileCreditsState,
  ProfileFocusTimeState,
  ProfileOverviewIdentity,
  ProfileTimelineItem,
  ProfileTimelinePreviewState,
  ProfileWorkspaceSummary,
} from './partsTypes';
import {
  isActionFailureResult,
  resolveActionFailureMessage,
  resolveActorScopedProfile,
} from './profilePartsLogic';
import {
  ProfileFocusTimeCard,
  ProfileIdentityHeaderCard,
  ProfilePlanAndCreditsCard,
  ProfileTimelinePreviewCard,
} from './ProfileOverviewCards';

export interface ProfileOverviewScreenProps {
  /** Required account + workspace scope key; resets local state and drops late answers on change. */
  scopeKey: string;
  /** Signed-in actor id used to enforce actor isolation against stale profiles. */
  actorId?: string | null;
  /** True only when the live actor owns a single verified personal workspace. */
  hasVerifiedPersonalWorkspace: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  profile: ProfileOverviewIdentity | null;
  fallbackEmail?: string | null;
  identityLoading?: boolean;
  identityError?: string | null;
  canEditProfile?: boolean;
  focusTime?: ProfileFocusTimeState;
  timeline?: ProfileTimelinePreviewState;
  credits?: ProfileCreditsState;
  currentWorkspace?: ProfileWorkspaceSummary | null;
  calendarIntegrationsEnabled?: boolean;
  now?: Date;
  timeZone?: string;
  onEditProfile?: () => void;
  onOpenTimerStats?: () => void;
  onRetryFocusTime?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onOpenTimeline?: () => void;
  onOpenTimelineItem?: (item: ProfileTimelineItem, route: string) => void;
  onRetryTimeline?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onOpenCalendarConnections?: () => void;
  onRetryCredits?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onOpenWorkspaceSettings?: () => void;
  onOpenSettings?: () => void;
  onOpenAppearance?: () => void;
  onOpenReminders?: () => void;
  onOpenFeedback?: () => void;
  onOpenAbout?: () => void;
  onRefresh?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onRetry?: () => void;
  onBack?: () => void;
}

const DEFAULT_FOCUS_TIME: ProfileFocusTimeState = {
  status: 'loading',
  stats: null,
};

const DEFAULT_TIMELINE: ProfileTimelinePreviewState = {
  status: 'loading',
  items: [],
};

const DEFAULT_CREDITS: ProfileCreditsState = {
  status: 'loading',
  credits: null,
};

export function ProfileOverviewScreen({
  scopeKey,
  actorId,
  hasVerifiedPersonalWorkspace,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  profile,
  fallbackEmail,
  identityLoading = false,
  identityError = null,
  canEditProfile = false,
  focusTime = DEFAULT_FOCUS_TIME,
  timeline = DEFAULT_TIMELINE,
  credits = DEFAULT_CREDITS,
  currentWorkspace = null,
  calendarIntegrationsEnabled = false,
  now,
  timeZone,
  onEditProfile,
  onOpenTimerStats,
  onRetryFocusTime,
  onOpenTimeline,
  onOpenTimelineItem,
  onRetryTimeline,
  onOpenCalendarConnections,
  onRetryCredits,
  onOpenWorkspaceSettings,
  onOpenSettings,
  onOpenAppearance,
  onOpenReminders,
  onOpenFeedback,
  onOpenAbout,
  onRefresh,
  onRetry,
  onBack,
}: ProfileOverviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { width, fontScale } = useWindowDimensions();

  const [refreshing, setRefreshing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset local transient state and fence in-flight actions when account/workspace changes.
  useEffect(() => {
    generationRef.current += 1;
    setRefreshing(false);
    setLocalError(null);
  }, [scopeKey, actorId]);

  const runScopedAction = useCallback(
    (
      action: () => ProfileActionResult | Promise<ProfileActionResult>,
      markRefreshing: boolean
    ) => {
      const generation = generationRef.current;
      if (markRefreshing) {
        setRefreshing(true);
      }
      setLocalError(null);

      let result: ProfileActionResult | Promise<ProfileActionResult>;
      try {
        result = action();
      } catch (error: unknown) {
        if (mountedRef.current && generationRef.current === generation) {
          if (markRefreshing) setRefreshing(false);
          setLocalError(
            resolveActionFailureMessage(error, m.commonSomethingWentWrong)
          );
        }
        return;
      }

      if (result && 'then' in result) {
        Promise.resolve(result).then(
          (resolved) => {
            if (!mountedRef.current || generationRef.current !== generation)
              return;
            if (markRefreshing) setRefreshing(false);
            if (isActionFailureResult(resolved)) {
              setLocalError(
                resolved.message?.trim() || m.commonSomethingWentWrong
              );
            }
          },
          (error: unknown) => {
            if (!mountedRef.current || generationRef.current !== generation)
              return;
            if (markRefreshing) setRefreshing(false);
            setLocalError(
              resolveActionFailureMessage(error, m.commonSomethingWentWrong)
            );
          }
        );
      } else {
        if (mountedRef.current && generationRef.current === generation) {
          if (markRefreshing) setRefreshing(false);
          if (isActionFailureResult(result)) {
            setLocalError(result.message?.trim() || m.commonSomethingWentWrong);
          }
        }
      }
    },
    [m.commonSomethingWentWrong]
  );

  const handleRefresh = useCallback(() => {
    if (!onRefresh || refreshing) return;
    runScopedAction(onRefresh, true);
  }, [onRefresh, refreshing, runScopedAction]);

  const matchedProfile = resolveActorScopedProfile(profile, actorId);
  const showIdentitySkeleton =
    identityLoading ||
    (actorId !== undefined &&
      actorId !== null &&
      matchedProfile === null &&
      !identityError);

  const signedIn = actorId === undefined || actorId !== null;
  const isTwoColumn = signedIn && width >= 720 * Math.max(1, fontScale);

  const primarySettingsRows = (
    [
      {
        id: 'settings',
        title: m.navSettings,
        icon: 'settings-outline',
        tone: 'gray',
        onPress: onOpenSettings,
      },
      {
        id: 'appearance',
        title: m.settingsAppearance,
        icon: 'color-palette-outline',
        tone: 'blue',
        onPress: onOpenAppearance,
      },
      {
        id: 'notifications',
        title: m.profileNotifications,
        icon: 'notifications-outline',
        tone: 'orange',
        onPress: onOpenReminders,
      },
    ] satisfies readonly {
      id: string;
      title: string;
      icon: IconName;
      tone: SorbetHueName | 'default';
      onPress?: () => void;
    }[]
  ).filter((row) => Boolean(row.onPress));

  const supportRows = (
    [
      {
        id: 'help',
        title: m.profileHelpFeedback,
        icon: 'help-buoy-outline',
        tone: 'blue',
        onPress: onOpenFeedback,
      },
      {
        id: 'about',
        title: m.profileAbout,
        icon: 'information-circle-outline',
        tone: 'gray',
        onPress: onOpenAbout,
      },
    ] satisfies readonly {
      id: string;
      title: string;
      icon: IconName;
      tone: SorbetHueName | 'default';
      onPress?: () => void;
    }[]
  ).filter((row) => Boolean(row.onPress));

  const hasSavedContent =
    matchedProfile !== null ||
    timeline.items.length > 0 ||
    focusTime.stats !== null ||
    credits.credits !== null;

  const timelineSection = signedIn ? (
    <ProfileTimelinePreviewCard
      hasVerifiedPersonalWorkspace={hasVerifiedPersonalWorkspace}
      timeline={timeline}
      locale={locale}
      now={now}
      timeZone={timeZone}
      onSeeAll={onOpenTimeline}
      onOpenItem={onOpenTimelineItem}
      onRetry={
        onRetryTimeline
          ? () => runScopedAction(onRetryTimeline, false)
          : undefined
      }
    />
  ) : null;

  const sidebarSections = (
    <View style={{ gap: theme.space['4'] }}>
      {signedIn && hasVerifiedPersonalWorkspace ? (
        <ProfilePlanAndCreditsCard
          credits={credits}
          currentWorkspace={currentWorkspace}
          calendarIntegrationsEnabled={calendarIntegrationsEnabled}
          locale={locale}
          timeZone={timeZone}
          onOpenCalendarConnections={onOpenCalendarConnections}
          onRetryCredits={
            onRetryCredits
              ? () => runScopedAction(onRetryCredits, false)
              : undefined
          }
          onOpenWorkspaceSettings={onOpenWorkspaceSettings}
        />
      ) : null}

      {primarySettingsRows.length > 0 || supportRows.length > 0 ? (
        <Section title={m.navSettings} grouped={false}>
          <View style={{ gap: theme.space['3'] }}>
            {primarySettingsRows.length > 0 ? (
              <Card padded={false}>
                {primarySettingsRows.map((row, idx) => (
                  <ListRow
                    key={row.id}
                    testID={`profile-link-${row.id}`}
                    title={row.title}
                    leadingIcon={row.icon}
                    leadingTone={row.tone}
                    showChevron
                    divider={idx < primarySettingsRows.length - 1}
                    onPress={row.onPress}
                  />
                ))}
              </Card>
            ) : null}

            {supportRows.length > 0 ? (
              <Card padded={false}>
                {supportRows.map((row, idx) => (
                  <ListRow
                    key={row.id}
                    testID={`profile-link-${row.id}`}
                    title={row.title}
                    leadingIcon={row.icon}
                    leadingTone={row.tone}
                    showChevron
                    divider={idx < supportRows.length - 1}
                    onPress={row.onPress}
                  />
                ))}
              </Card>
            ) : null}
          </View>
        </Section>
      ) : null}
    </View>
  );

  return (
    <Screen
      testID="profile-overview-screen"
      title={m.profileTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="person-outline"
        onRetry={onRetry}
        labels={{
          loading: m.profileLoading,
          emptyTitle: m.profileTimelineEmpty,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          testID="profile-overview-scroll"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
              />
            ) : undefined
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          {localError ? (
            <Banner
              testID="profile-overview-local-error"
              tone="error"
              title={localError}
              actionLabel={onRefresh ? m.commonRetry : undefined}
              onAction={onRefresh ? handleRefresh : undefined}
            />
          ) : null}

          <ProfileIdentityHeaderCard
            profile={matchedProfile}
            loading={showIdentitySkeleton}
            fallbackEmail={fallbackEmail}
            locale={locale}
            canEditProfile={canEditProfile}
            onEditProfile={onEditProfile}
          />

          {signedIn && hasVerifiedPersonalWorkspace ? (
            <ProfileFocusTimeCard
              focusTime={focusTime}
              locale={locale}
              onSeeAll={onOpenTimerStats}
              onRetry={
                onRetryFocusTime
                  ? () => runScopedAction(onRetryFocusTime, false)
                  : undefined
              }
            />
          ) : null}

          {isTwoColumn && timelineSection ? (
            <View style={[styles.twoColumn, { gap: theme.space['4'] }]}>
              <View style={styles.primaryCol}>{timelineSection}</View>
              <View style={styles.sidebarCol}>{sidebarSections}</View>
            </View>
          ) : (
            <View style={{ gap: theme.space['4'] }}>
              {timelineSection}
              {sidebarSections}
            </View>
          )}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  twoColumn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  primaryCol: {
    flex: 3,
  },
  sidebarCol: {
    flex: 2,
  },
});
