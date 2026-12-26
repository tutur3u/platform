import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { ReminderSettingsScreen } from './ReminderSettingsScreen';
import type { ReminderSettingsDraft, ReminderStatusInfo } from './types';

const defaultSettings: ReminderSettingsDraft = {
  tasksEnabled: true,
  eventsEnabled: true,
  taskOffsets: ['3d', '1d', '12h', '3h', '1h'],
  eventOffsets: ['3d', '1d', '12h', '3h', '1h'],
};

const accountBSettings: ReminderSettingsDraft = {
  tasksEnabled: false,
  eventsEnabled: true,
  taskOffsets: ['1h'],
  eventOffsets: ['1d', '1h'],
};

const statusWithPermissionOff: ReminderStatusInfo = {
  notificationsEnabled: false,
  scheduledCount: 4,
  lastCheckedLabel: 'Dec 25, 10:00 AM',
  nextReminderLabel: 'Dec 25, 2:00 PM',
  isRefreshing: false,
  hasError: false,
};

describe('ReminderSettingsScreen', () => {
  test('hydrates on ready, preserves touched edits across refreshes, surfaces save error details, and recovers on retry', async () => {
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValueOnce(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="loading"
          scopeKey="acct-1"
          settings={null}
          reminderStatus={null}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          settings={defaultSettings}
          reminderStatus={statusWithPermissionOff}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('reminders-save')).toBeNull();
    expect(screen.getByText('4 scheduled')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('reminders-task-chip-3d'));
    expect(screen.getByTestId('reminders-save')).toBeOnTheScreen();

    // Background settings refresh preserves touched taskOffsets while syncing untouched eventsEnabled.
    await rerender(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          settings={{
            ...defaultSettings,
            eventsEnabled: false,
            taskOffsets: ['3d', '1d', '12h', '3h', '1h'],
          }}
          reminderStatus={statusWithPermissionOff}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('reminders-task-chip-3d').props.accessibilityState
        .checked
    ).toBe(false);
    expect(screen.queryByTestId('reminders-event-chip-3d')).toBeNull();

    // First save fails -> localized title AND error detail shown, Save stays unlocked for retry.
    await fireEvent.press(screen.getByTestId('reminders-save'));
    expect(onSave).toHaveBeenCalledWith({
      ...defaultSettings,
      eventsEnabled: false,
      taskOffsets: ['1d', '12h', '3h', '1h'],
    });
    expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
    expect(screen.getByText('disk full')).toBeOnTheScreen();

    // Retry save succeeds.
    await fireEvent.press(screen.getByTestId('reminders-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('re-hydrates new account settings on scopeKey switch, clears errors/dialogs, and ignores late rejections', async () => {
    let rejectAccountASave: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectAccountASave = reject;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          settings={defaultSettings}
          reminderStatus={statusWithPermissionOff}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('reminders-task-chip-3d'));
    await fireEvent.press(screen.getByTestId('reminders-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Switch to Account B before Account A's save settles.
    await rerender(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-2"
          settings={accountBSettings}
          reminderStatus={statusWithPermissionOff}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    // Account B's preferences are shown (tasks disabled, Save hidden).
    expect(screen.queryByTestId('reminders-task-chip-3d')).toBeNull();
    expect(
      screen.getByTestId('reminders-event-chip-3d').props.accessibilityState
        .checked
    ).toBe(false);
    expect(
      screen.getByTestId('reminders-event-chip-1d').props.accessibilityState
        .checked
    ).toBe(true);
    expect(screen.queryByTestId('reminders-save')).toBeNull();

    // Late rejection from Account A must not appear on Account B.
    rejectAccountASave?.(new Error('account A write failed'));
    await Promise.resolve();
    expect(screen.queryByText('account A write failed')).toBeNull();
  });

  test('syncs clean external updates to settings when draft is not dirty', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          settings={defaultSettings}
          reminderStatus={statusWithPermissionOff}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('reminders-task-chip-3d')).toBeOnTheScreen();
    expect(screen.queryByTestId('reminders-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          settings={{ ...defaultSettings, tasksEnabled: false }}
          reminderStatus={statusWithPermissionOff}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('reminders-task-chip-3d')).toBeNull();
    expect(screen.queryByTestId('reminders-save')).toBeNull();
  });

  test('surfaces visible errors when onRefresh or onEnableNotifications rejects and supports VI locale', async () => {
    const vi = getMessages('vi');
    const onEnableNotifications = jest
      .fn()
      .mockRejectedValueOnce(new Error('permission denied'))
      .mockResolvedValueOnce(undefined);
    const onRefresh = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline timeout'))
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <ReminderSettingsScreen
          status="ready"
          scopeKey="acct-1"
          offline
          locale="vi"
          settings={defaultSettings}
          reminderStatus={{ ...statusWithPermissionOff, hasError: true }}
          onSave={jest.fn()}
          onEnableNotifications={onEnableNotifications}
          onRefresh={onRefresh}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(vi.screenOfflineTitle)).toBeOnTheScreen();
    expect(screen.getByText(vi.remindersPermissionOff)).toBeOnTheScreen();
    expect(screen.getByTestId('reminders-refresh-error')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('reminders-enable-notifications'));
    expect(onEnableNotifications).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('reminders-permission-error')).toBeOnTheScreen();
    expect(screen.getByText('permission denied')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('reminders-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId('reminders-refresh-action-error')
    ).toBeOnTheScreen();
    expect(screen.getByText('offline timeout')).toBeOnTheScreen();

    await fireEvent(
      screen.getByTestId('reminders-event-switch'),
      'valueChange',
      false
    );
    expect(screen.queryByTestId('reminders-event-chip-3d')).toBeNull();
  });

  test('respects canManage=false, confirms dirty Back and Android back, and hides content on no-permission', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const { rerender } = await render(
        <ThemeProvider reducedMotion>
          <ReminderSettingsScreen
            status="ready"
            scopeKey="acct-1"
            canManage={false}
            settings={defaultSettings}
            reminderStatus={statusWithPermissionOff}
            onSave={jest.fn()}
            onBack={onBack}
          />
        </ThemeProvider>
      );

      await fireEvent.press(screen.getByTestId('reminders-task-chip-1h'));
      expect(screen.queryByTestId('reminders-save')).toBeNull();

      await rerender(
        <ThemeProvider reducedMotion>
          <ReminderSettingsScreen
            status="ready"
            scopeKey="acct-1"
            canManage
            settings={defaultSettings}
            reminderStatus={statusWithPermissionOff}
            onSave={jest.fn()}
            onBack={onBack}
          />
        </ThemeProvider>
      );

      await fireEvent.press(screen.getByTestId('reminders-task-chip-1h'));
      await act(async () => {
        hardwareBackCallback?.();
      });
      expect(screen.getByTestId('reminders-discard-dialog')).toBeOnTheScreen();
      expect(onBack).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByText('Discard'));
      expect(onBack).toHaveBeenCalledTimes(1);

      await rerender(
        <ThemeProvider reducedMotion>
          <ReminderSettingsScreen
            status="no-permission"
            scopeKey="acct-1"
            settings={defaultSettings}
            reminderStatus={statusWithPermissionOff}
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByText(en.remindersTitle)).toBeOnTheScreen();
      expect(screen.getByText(en.screenNoPermissionTitle)).toBeOnTheScreen();
      expect(screen.queryByTestId('reminders-task-switch')).toBeNull();
    } finally {
      backSpy.mockRestore();
    }
  });
});
