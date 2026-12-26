import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';
import {
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { CalendarAppSettingsSection } from './CalendarAppSettingsSection';
import { TimerAppSettingsSection } from './TimerAppSettingsSection';
import type {
  CalendarAppSettingsState,
  CentralAppSettingsId,
  PomodoroSettingsSummary,
  TimerApprovalThresholdSummary,
} from './partsTypes';

export interface AppSettingsScreenProps {
  /** Required account + workspace key; changing it resets child sheets and pending state. */
  scopeKey: string;
  /** Supported central apps: `tasks`, `calendar`, `timer`. Finance and Mail use their dedicated screens. */
  appId: CentralAppSettingsId | string;
  status: ScreenStatus;
  hasWorkspace?: boolean;
  isPersonalWorkspace?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  // Calendar props
  calendar?: CalendarAppSettingsState | null;
  personalTimezone?: string | null;
  calendarIntegrationsEnabled?: boolean;
  onSaveFirstDayOfWeek?: (
    preference: FirstDayOfWeekPreference
  ) => void | Promise<void>;
  onRetryCalendarSettings?: () => void;
  onOpenTimeZoneSettings?: () => void;
  onOpenCalendarConnections?: () => void;
  // Timer props
  pomodoro?: PomodoroSettingsSummary | null;
  canManageTimeTrackingRequests?: boolean;
  canManageWorkspaceSettings?: boolean;
  threshold?: TimerApprovalThresholdSummary | null;
  focusThreshold?: boolean;
  pomodoroError?: string | null;
  thresholdError?: string | null;
  onOpenPomodoroSettings?: () => void;
  onOpenThresholdSettings?: () => void;
  // Offline link (shown for tasks and calendar only; omitted for timer)
  onOpenOfflineData?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

const CENTRAL_APP_IDS = new Set<string>(['tasks', 'calendar', 'timer']);
const OFFLINE_LINK_APPS = new Set<string>(['tasks', 'calendar']);

function appTitle(appId: string, locale: Locale): string {
  const m = getMessages(locale);
  switch (appId) {
    case 'tasks':
      return m.navTasks;
    case 'calendar':
      return m.navCalendar;
    case 'timer':
      return m.timerTitle;
    default:
      return m.settingsProductSettings;
  }
}

export function AppSettingsScreen({
  scopeKey,
  appId,
  status,
  hasWorkspace = true,
  isPersonalWorkspace = false,
  offline = false,
  errorBanner,
  locale = 'en',
  calendar = null,
  personalTimezone = null,
  calendarIntegrationsEnabled = false,
  onSaveFirstDayOfWeek,
  onRetryCalendarSettings,
  onOpenTimeZoneSettings,
  onOpenCalendarConnections,
  pomodoro = null,
  canManageTimeTrackingRequests = false,
  canManageWorkspaceSettings = false,
  threshold = null,
  focusThreshold = false,
  pomodoroError,
  thresholdError,
  onOpenPomodoroSettings,
  onOpenThresholdSettings,
  onOpenOfflineData,
  onRetry,
  onBack,
  errorDescription,
}: AppSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isSupported = CENTRAL_APP_IDS.has(appId);
  const title =
    status === 'no-permission'
      ? m.settingsProductSettings
      : appTitle(appId, locale);

  return (
    <Screen
      testID={`app-settings-${appId}`}
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready' && isSupported}
        errorBanner={errorBanner}
        emptyIcon="settings-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsAppSettingsEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!isSupported ? (
          <View style={styles.center}>
            <EmptyState
              testID="app-settings-unsupported"
              icon="settings-outline"
              tone="gray"
              title={m.settingsAppUnsupported}
            />
          </View>
        ) : (
          <ScrollView
            key={appId}
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['5'],
            }}
          >
            {appId === 'calendar' ? (
              <CalendarAppSettingsSection
                key={scopeKey}
                scopeKey={scopeKey}
                calendar={calendar}
                personalTimezone={personalTimezone}
                hasWorkspace={hasWorkspace}
                calendarIntegrationsEnabled={calendarIntegrationsEnabled}
                locale={locale}
                onSaveFirstDayOfWeek={onSaveFirstDayOfWeek}
                onRetryCalendarSettings={onRetryCalendarSettings}
                onOpenTimeZoneSettings={onOpenTimeZoneSettings}
                onOpenCalendarConnections={onOpenCalendarConnections}
              />
            ) : null}

            {appId === 'timer' ? (
              <TimerAppSettingsSection
                scopeKey={scopeKey}
                pomodoro={pomodoro}
                isPersonalWorkspace={isPersonalWorkspace}
                canManageTimeTrackingRequests={canManageTimeTrackingRequests}
                canManageWorkspaceSettings={canManageWorkspaceSettings}
                threshold={threshold}
                focusThreshold={focusThreshold}
                pomodoroError={pomodoroError}
                thresholdError={thresholdError}
                locale={locale}
                onOpenPomodoroSettings={onOpenPomodoroSettings}
                onOpenThresholdSettings={onOpenThresholdSettings}
              />
            ) : null}

            {OFFLINE_LINK_APPS.has(appId) && onOpenOfflineData ? (
              <Section
                title={m.offlineSectionTitle}
                description={m.settingsFooterOffline}
              >
                <ListRow
                  testID={`app-settings-${appId}-offline`}
                  title={m.settingsAppOfflineData}
                  subtitle={m.settingsAppOfflineDataDescription}
                  leadingIcon="cloud-download-outline"
                  showChevron
                  onPress={onOpenOfflineData}
                />
              </Section>
            ) : null}
          </ScrollView>
        )}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
  },
});
