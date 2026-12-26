import React, { useMemo } from 'react';
import { ScrollView } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';
import {
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import type {
  AppSettingsHubId,
  CalendarAppSettingsState,
  PomodoroSettingsSummary,
} from './partsTypes';

export interface AppSettingsHubScreenProps {
  /** Required account + workspace key. */
  scopeKey: string;
  status: ScreenStatus;
  hasWorkspace: boolean;
  tasksVisible?: boolean;
  calendarVisible?: boolean;
  calendarPreferences?: Pick<
    CalendarAppSettingsState,
    'userPreference' | 'workspacePreference'
  > | null;
  financeVisible?: boolean;
  financeShowAmounts?: boolean;
  timerVisible?: boolean;
  pomodoroSummary?: PomodoroSettingsSummary | null;
  mailVisible?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onSelectApp: (appId: AppSettingsHubId) => void;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

interface AppRowItem {
  readonly id: AppSettingsHubId;
  readonly icon: IconName;
  readonly title: string;
  readonly value?: string;
}

export function resolveEffectiveFirstDayLabel(
  userPreference: FirstDayOfWeekPreference,
  workspacePreference: FirstDayOfWeekPreference,
  locale: Locale
): string {
  const m = getMessages(locale);
  const effective =
    userPreference !== 'auto' ? userPreference : workspacePreference;
  switch (effective) {
    case 'sunday':
      return m.settingsFirstDaySunday;
    case 'monday':
      return m.settingsFirstDayMonday;
    case 'saturday':
      return m.settingsFirstDaySaturday;
    case 'auto':
      return m.settingsFirstDayAuto;
  }
}

export function AppSettingsHubScreen({
  scopeKey,
  status,
  hasWorkspace,
  tasksVisible = true,
  calendarVisible = true,
  calendarPreferences,
  financeVisible = true,
  financeShowAmounts = false,
  timerVisible = false,
  pomodoroSummary,
  mailVisible = false,
  offline = false,
  errorBanner,
  locale = 'en',
  onSelectApp,
  onRetry,
  onBack,
  errorDescription,
}: AppSettingsHubScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const rows = useMemo<readonly AppRowItem[]>(() => {
    const items: AppRowItem[] = [];
    if (tasksVisible) {
      items.push({
        id: 'tasks',
        icon: 'checkbox-outline',
        title: m.navTasks,
      });
    }
    if (calendarVisible) {
      const effectiveDay = resolveEffectiveFirstDayLabel(
        calendarPreferences?.userPreference ?? 'auto',
        calendarPreferences?.workspacePreference ?? 'auto',
        locale
      );
      items.push({
        id: 'calendar',
        icon: 'calendar-outline',
        title: m.navCalendar,
        value: formatMessage(
          m.settingsFirstDaySummary,
          { day: effectiveDay },
          locale
        ),
      });
    }
    if (financeVisible) {
      items.push({
        id: 'finance',
        icon: 'wallet-outline',
        title: m.navFinance,
        value: financeShowAmounts
          ? m.settingsFinanceAmountsShown
          : m.settingsFinanceAmountsHidden,
      });
    }
    if (timerVisible) {
      items.push({
        id: 'timer',
        icon: 'timer-outline',
        title: m.timerTitle,
        value: pomodoroSummary
          ? formatMessage(
              m.settingsPomodoroSummary,
              {
                focus: pomodoroSummary.focusMinutes,
                shortBreak: pomodoroSummary.shortBreakMinutes,
              },
              locale
            )
          : undefined,
      });
    }
    if (mailVisible && hasWorkspace) {
      items.push({
        id: 'mail',
        icon: 'mail-outline',
        title: m.mailTitle,
        value: m.settingsMailSummary,
      });
    }
    return items;
  }, [
    calendarPreferences,
    calendarVisible,
    financeShowAmounts,
    financeVisible,
    hasWorkspace,
    locale,
    m,
    mailVisible,
    pomodoroSummary,
    tasksVisible,
    timerVisible,
  ]);

  const effectiveStatus: ScreenStatus =
    status === 'ready' && rows.length === 0 ? 'empty' : status;

  return (
    <Screen
      testID="app-settings-hub-screen"
      title={m.settingsAppsGroup}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={rows.length > 0}
        errorBanner={errorBanner}
        emptyIcon="grid-outline"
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
        <ScrollView
          key={scopeKey}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
          }}
        >
          <Section title={m.settingsAppsGroup}>
            {rows.map((row, index) => (
              <ListRow
                key={row.id}
                testID={`settings-app-row-${row.id}`}
                title={row.title}
                value={row.value}
                leadingIcon={row.icon}
                showChevron
                divider={index < rows.length - 1}
                onPress={() => onSelectApp(row.id)}
              />
            ))}
          </Section>
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
