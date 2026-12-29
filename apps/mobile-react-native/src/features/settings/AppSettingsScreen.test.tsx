import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { AppSettingsHubScreen } from './AppSettingsHubScreen';
import { AppSettingsScreen } from './AppSettingsScreen';

describe('AppSettingsHubScreen', () => {
  test('renders visible apps with exact summaries and omits excluded areas', async () => {
    const onSelectApp = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <AppSettingsHubScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          hasWorkspace
          calendarPreferences={{
            userPreference: 'auto',
            workspacePreference: 'monday',
          }}
          financeShowAmounts={false}
          timerVisible
          pomodoroSummary={{ focusMinutes: 25, shortBreakMinutes: 5 }}
          mailVisible
          onSelectApp={onSelectApp}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('settings-app-row-tasks')).toBeOnTheScreen();
    expect(screen.getByText('First day: Monday')).toBeOnTheScreen();
    expect(screen.getByText('Amounts hidden')).toBeOnTheScreen();
    expect(screen.getByText('25 min focus · 5 min break')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-app-row-mail')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-app-row-assistant')).toBeNull();

    await fireEvent.press(screen.getByTestId('settings-app-row-calendar'));
    expect(onSelectApp).toHaveBeenCalledWith('calendar');
  });

  test('hides mail when no workspace is selected and handles no-permission state', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppSettingsHubScreen
          scopeKey="acc-1:none"
          status="ready"
          hasWorkspace={false}
          mailVisible
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-app-row-mail')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsHubScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          hasWorkspace
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-app-row-tasks')).toBeNull();
  });
});

describe('AppSettingsScreen', () => {
  test('tasks shows offline link while timer omits offline link', async () => {
    const onOpenOfflineData = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:ws-1"
          appId="tasks"
          status="ready"
          onOpenOfflineData={onOpenOfflineData}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('app-settings-tasks-offline')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('app-settings-tasks-offline'));
    expect(onOpenOfflineData).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:ws-1"
          appId="timer"
          status="ready"
          pomodoro={{ focusMinutes: 30, shortBreakMinutes: 5 }}
          onOpenOfflineData={onOpenOfflineData}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('settings-pomodoro-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('app-settings-timer-offline')).toBeNull();
  });

  test('calendar first-day save failure reverts to server value and scopeKey closes picker', async () => {
    const onSaveFirstDayOfWeek = jest
      .fn()
      .mockRejectedValue(new Error('save failed'));
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:ws-1"
          appId="calendar"
          status="ready"
          hasWorkspace
          calendarIntegrationsEnabled
          calendar={{
            userPreference: 'auto',
            workspacePreference: 'sunday',
            userLoaded: true,
            isFromCache: true,
          }}
          personalTimezone="Asia/Ho_Chi_Minh"
          onSaveFirstDayOfWeek={onSaveFirstDayOfWeek}
          onOpenTimeZoneSettings={jest.fn()}
          onOpenCalendarConnections={jest.fn()}
          onOpenOfflineData={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Cached')).toBeOnTheScreen();
    expect(screen.getByText('Sunday')).toBeOnTheScreen();
    expect(screen.getByText('Asia/Ho_Chi_Minh')).toBeOnTheScreen();
    expect(
      screen.getByTestId('settings-calendar-connections-row')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('app-settings-calendar-offline')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('settings-first-day-row'));
    expect(screen.getByTestId('settings-first-day-sheet')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('first-day-option-monday'));
    await waitFor(() => {
      expect(
        screen.getByTestId('settings-first-day-save-error')
      ).toBeOnTheScreen();
    });
    // Reverted back to server value ('auto')
    expect(
      screen.getByTestId('first-day-option-auto').props.accessibilityState
        .selected
    ).toBe(true);
    expect(
      screen.getByTestId('first-day-option-monday').props.accessibilityState
        .selected
    ).toBe(false);

    // Scope change closes the sheet
    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-2:ws-2"
          appId="calendar"
          status="ready"
          calendar={{
            userPreference: 'auto',
            workspacePreference: 'sunday',
            userLoaded: true,
          }}
          onSaveFirstDayOfWeek={onSaveFirstDayOfWeek}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-first-day-sheet')).toBeNull();
  });

  test('timer threshold requires shared workspace plus both permissions and supports focusThreshold', async () => {
    const onOpenThresholdSettings = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:personal"
          appId="timer"
          status="ready"
          isPersonalWorkspace
          pomodoro={{ focusMinutes: 30, shortBreakMinutes: 5 }}
          canManageTimeTrackingRequests
          canManageWorkspaceSettings
          threshold={{ days: 3, gracePeriodMinutes: 10 }}
          focusThreshold
          onOpenThresholdSettings={onOpenThresholdSettings}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-request-threshold-row')).toBeNull();
    expect(onOpenThresholdSettings).not.toHaveBeenCalled();

    // Missing one permission keeps threshold hidden
    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:team"
          appId="timer"
          status="ready"
          isPersonalWorkspace={false}
          pomodoro={{ focusMinutes: 30, shortBreakMinutes: 5 }}
          canManageTimeTrackingRequests
          canManageWorkspaceSettings={false}
          threshold={{ days: 3, gracePeriodMinutes: 10 }}
          focusThreshold
          onOpenThresholdSettings={onOpenThresholdSettings}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-request-threshold-row')).toBeNull();
    expect(onOpenThresholdSettings).not.toHaveBeenCalled();

    // Both permissions on shared workspace reveals threshold and auto-opens once
    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:team"
          appId="timer"
          status="ready"
          isPersonalWorkspace={false}
          pomodoro={{ focusMinutes: 30, shortBreakMinutes: 5 }}
          canManageTimeTrackingRequests
          canManageWorkspaceSettings
          threshold={{ days: 3, gracePeriodMinutes: 10 }}
          focusThreshold
          onOpenThresholdSettings={onOpenThresholdSettings}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('settings-request-threshold-row')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Entries older than 3 days need approval')
    ).toBeOnTheScreen();
    expect(onOpenThresholdSettings).toHaveBeenCalledTimes(1);

    // Switching to another shared workspace does not re-trigger focusThreshold auto-open
    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:team-2"
          appId="timer"
          status="ready"
          isPersonalWorkspace={false}
          pomodoro={{ focusMinutes: 30, shortBreakMinutes: 5 }}
          canManageTimeTrackingRequests
          canManageWorkspaceSettings
          threshold={{ days: 5, gracePeriodMinutes: 15 }}
          focusThreshold
          onOpenThresholdSettings={onOpenThresholdSettings}
        />
      </ThemeProvider>
    );
    expect(onOpenThresholdSettings).toHaveBeenCalledTimes(1);
  });

  test('handles unsupported appId and no-permission without leaking app details', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:ws-1"
          appId="unknown"
          status="ready"
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('app-settings-unsupported')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppSettingsScreen
          scopeKey="acc-1:ws-1"
          appId="calendar"
          status="no-permission"
          calendar={{
            userPreference: 'monday',
            workspacePreference: 'auto',
            userLoaded: true,
          }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('App settings')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-first-day-row')).toBeNull();
  });
});
