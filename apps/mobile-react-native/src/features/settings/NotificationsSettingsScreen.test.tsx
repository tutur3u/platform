import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NotificationsSettingsScreen } from './NotificationsSettingsScreen';

async function renderScreen(
  props: Partial<React.ComponentProps<typeof NotificationsSettingsScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof NotificationsSettingsScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    devicePermission: 'granted',
    push: { enabled: true, loading: false },
    onTogglePushNotifications: jest.fn(),
    onRequestDevicePermission: jest.fn(),
    onOpenSystemSettings: jest.fn(),
    onOpenReminders: jest.fn(),
  };

  return await render(
    <ThemeProvider reducedMotion>
      <NotificationsSettingsScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('NotificationsSettingsScreen', () => {
  test('shows phone permission separately, reports refusal, offers opening phone settings, and never shows push as on when denied', async () => {
    const onOpenSystemSettings = jest.fn().mockResolvedValue(undefined);
    const onTogglePushNotifications = jest.fn();

    await renderScreen({
      devicePermission: 'denied',
      push: { enabled: true, loading: false },
      onOpenSystemSettings,
      onTogglePushNotifications,
    });

    expect(
      screen.getByTestId('notifications-phone-denied-banner')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Notifications are off in phone settings')
    ).toBeOnTheScreen();

    const pushSwitch = screen.getByTestId('settings-push-switch');
    expect(pushSwitch.props.value).toBe(false);
    expect(pushSwitch.props.disabled).toBe(true);

    await fireEvent.press(screen.getByText('Open phone settings'));
    expect(onOpenSystemSettings).toHaveBeenCalledTimes(1);
    expect(onTogglePushNotifications).not.toHaveBeenCalled();
  });

  test('never shows push as on when phone permission is undetermined and allows requesting permission', async () => {
    const onRequestDevicePermission = jest.fn().mockResolvedValue(undefined);
    await renderScreen({
      devicePermission: 'undetermined',
      push: { enabled: true, loading: false },
      onRequestDevicePermission,
    });

    expect(
      screen.getByTestId('notifications-phone-undetermined-banner')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('settings-push-switch').props.value).toBe(false);

    await fireEvent.press(screen.getByText('Enable notifications'));
    expect(onRequestDevicePermission).toHaveBeenCalledTimes(1);
  });

  test('toggles push when phone permission is granted, reverts on failed save, and toggles disclosure', async () => {
    const onTogglePushNotifications = jest
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(undefined);
    const onOpenReminders = jest.fn();

    await renderScreen({
      devicePermission: 'granted',
      push: { enabled: true, loading: false },
      onTogglePushNotifications,
      onOpenReminders,
    });

    const pushSwitch = screen.getByTestId('settings-push-switch');
    expect(pushSwitch.props.value).toBe(true);

    await fireEvent(pushSwitch, 'valueChange', false);
    await waitFor(() => {
      expect(
        screen.getByText('Could not update push notifications. Try again.')
      ).toBeOnTheScreen();
    });
    expect(screen.getByTestId('settings-push-switch').props.value).toBe(true);

    await fireEvent.press(
      screen.getByTestId('settings-push-disclosure-toggle')
    );
    expect(
      screen.getByTestId('settings-push-disclosure-body')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('settings-reminders-row'));
    expect(onOpenReminders).toHaveBeenCalledTimes(1);
  });

  test('resets disclosure, pending state, and errors when scopeKey changes and ignores late rejections', async () => {
    let rejectToggle!: (reason?: unknown) => void;
    const onTogglePushNotifications = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectToggle = reject;
        })
    );

    const { rerender } = await renderScreen({
      devicePermission: 'granted',
      push: { enabled: true, loading: false },
      onTogglePushNotifications,
    });

    await fireEvent.press(
      screen.getByTestId('settings-push-disclosure-toggle')
    );
    expect(
      screen.getByTestId('settings-push-disclosure-body')
    ).toBeOnTheScreen();

    await fireEvent(
      screen.getByTestId('settings-push-switch'),
      'valueChange',
      false
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          devicePermission="granted"
          push={{ enabled: false, loading: false }}
          onTogglePushNotifications={onTogglePushNotifications}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('settings-push-disclosure-body')).toBeNull();
    expect(screen.getByTestId('settings-push-switch').props.value).toBe(false);

    await act(async () => {
      rejectToggle(new Error('stale scope rejection'));
    });

    expect(
      screen.queryByText('Could not update push notifications. Try again.')
    ).toBeNull();
  });

  test('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          devicePermission="granted"
          push={null}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText('Manage your notification preferences')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          devicePermission="granted"
          push={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          devicePermission="granted"
          push={{ enabled: true, loading: false }}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-push-row')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          devicePermission="granted"
          push={{ enabled: true, loading: false }}
          onOpenReminders={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Notifications')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-push-row')).toBeNull();
    expect(screen.queryByTestId('settings-reminders-row')).toBeNull();
  });

  test('asks phone permission first when undetermined and both callbacks are wired, and keeps switch off and disabled while loading', async () => {
    const onRequestDevicePermission = jest.fn().mockResolvedValue(undefined);
    const onTogglePushNotifications = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await renderScreen({
      devicePermission: 'undetermined',
      push: { enabled: null, loading: true },
      onRequestDevicePermission,
      onTogglePushNotifications,
    });

    const loadingSwitch = screen.getByTestId('settings-push-switch');
    expect(loadingSwitch.props.value).toBe(false);
    expect(loadingSwitch.props.disabled).toBe(true);

    // Even when granted, a loading push preference stays off and disabled until known
    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          devicePermission="granted"
          push={{ enabled: true, loading: true }}
          onRequestDevicePermission={onRequestDevicePermission}
          onTogglePushNotifications={onTogglePushNotifications}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('settings-push-switch').props.value).toBe(false);
    expect(screen.getByTestId('settings-push-switch').props.disabled).toBe(
      true
    );

    // Once loaded with undetermined OS permission, toggling on calls onRequestDevicePermission first
    await rerender(
      <ThemeProvider reducedMotion>
        <NotificationsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          devicePermission="undetermined"
          push={{ enabled: false, loading: false }}
          onRequestDevicePermission={onRequestDevicePermission}
          onTogglePushNotifications={onTogglePushNotifications}
        />
      </ThemeProvider>
    );
    const readySwitch = screen.getByTestId('settings-push-switch');
    expect(readySwitch.props.disabled).toBe(false);
    await fireEvent(readySwitch, 'valueChange', true);
    expect(onRequestDevicePermission).toHaveBeenCalledTimes(1);
    // The same tap also saves the switch as on, after the phone was asked.
    await waitFor(() => {
      expect(onTogglePushNotifications).toHaveBeenCalledTimes(1);
    });
    expect(onTogglePushNotifications).toHaveBeenCalledWith(true);
    expect(onRequestDevicePermission.mock.invocationCallOrder[0]).toBeLessThan(
      onTogglePushNotifications.mock.invocationCallOrder[0] ?? 0
    );
  });
});
