import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, ListRow, Section, useTheme } from '../../ui';
import type {
  PomodoroSettingsSummary,
  TimerApprovalThresholdSummary,
} from './partsTypes';

export interface TimerAppSettingsSectionProps {
  /** Required account + workspace key. */
  scopeKey: string;
  pomodoro: PomodoroSettingsSummary | null;
  isPersonalWorkspace: boolean;
  canManageTimeTrackingRequests: boolean;
  canManageWorkspaceSettings: boolean;
  threshold: TimerApprovalThresholdSummary | null;
  /** Opens the approval threshold editor once it is eligible and loaded (matches ?focus=threshold). */
  focusThreshold?: boolean;
  pomodoroError?: string | null;
  thresholdError?: string | null;
  locale?: Locale;
  onOpenPomodoroSettings?: () => void;
  onOpenThresholdSettings?: () => void;
}

export function TimerAppSettingsSection({
  pomodoro,
  isPersonalWorkspace,
  canManageTimeTrackingRequests,
  canManageWorkspaceSettings,
  threshold,
  focusThreshold = false,
  pomodoroError,
  thresholdError,
  locale = 'en',
  onOpenPomodoroSettings,
  onOpenThresholdSettings,
}: TimerAppSettingsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const showThreshold =
    !isPersonalWorkspace &&
    canManageTimeTrackingRequests &&
    canManageWorkspaceSettings &&
    threshold !== null;

  const hasConsumedFocusRef = useRef(false);
  const prevFocusThresholdRef = useRef(focusThreshold);
  const onOpenThresholdRef = useRef(onOpenThresholdSettings);
  onOpenThresholdRef.current = onOpenThresholdSettings;

  useEffect(() => {
    if (!focusThreshold) {
      hasConsumedFocusRef.current = false;
      prevFocusThresholdRef.current = false;
      return;
    }
    if (!prevFocusThresholdRef.current) {
      hasConsumedFocusRef.current = false;
      prevFocusThresholdRef.current = true;
    }
    if (!showThreshold || hasConsumedFocusRef.current) return;
    hasConsumedFocusRef.current = true;
    onOpenThresholdRef.current?.();
  }, [focusThreshold, showThreshold]);

  const pomodoroValue = pomodoro
    ? formatMessage(
        m.settingsPomodoroSummary,
        {
          focus: pomodoro.focusMinutes,
          shortBreak: pomodoro.shortBreakMinutes,
        },
        locale
      )
    : m.commonLoading;

  const thresholdValue =
    threshold === null
      ? undefined
      : threshold.days === null
        ? m.timerRequestsThresholdNoApproval
        : formatMessage(
            m.settingsRequestThresholdSummary,
            { days: threshold.days },
            locale
          );

  return (
    <View style={{ gap: theme.space['5'] }}>
      <Section
        title={m.settingsAppFocusGroup}
        description={m.settingsFooterDevice}
      >
        <ListRow
          testID="settings-pomodoro-row"
          title={m.settingsPomodoroTitle}
          value={pomodoroValue}
          leadingIcon="timer-outline"
          showChevron={Boolean(onOpenPomodoroSettings)}
          disabled={pomodoro === null || !onOpenPomodoroSettings}
          onPress={
            pomodoro !== null && onOpenPomodoroSettings
              ? onOpenPomodoroSettings
              : undefined
          }
        />
      </Section>

      {pomodoroError ? (
        <Banner
          testID="settings-pomodoro-error"
          tone="error"
          title={pomodoroError}
        />
      ) : null}

      {showThreshold ? (
        <Section
          title={m.settingsAppRequestsGroup}
          description={m.settingsFooterWorkspace}
        >
          <ListRow
            testID="settings-request-threshold-row"
            title={m.settingsApprovalThreshold}
            value={thresholdValue}
            leadingIcon="checkmark-done-outline"
            showChevron={Boolean(onOpenThresholdSettings)}
            onPress={onOpenThresholdSettings}
          />
        </Section>
      ) : null}

      {showThreshold && thresholdError ? (
        <Banner
          testID="settings-threshold-error"
          tone="error"
          title={thresholdError}
        />
      ) : null}
    </View>
  );
}
