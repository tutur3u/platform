import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { ThresholdSettingsSheet } from './ThresholdSettingsSheet';

describe('ThresholdSettingsSheet', () => {
  test('validates non-negative whole numbers, accepts 0 days, and submits exact server threshold payload', async () => {
    const en = getMessages('en');
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <ThresholdSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          canManageRequests
          canManageWorkspaceSettings
          currentThreshold={2}
          currentStatusChangeGracePeriodMinutes={5}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Negative threshold refused.
    await fireEvent.changeText(
      screen.getByTestId('threshold-days-input'),
      '-1'
    );
    await fireEvent.press(screen.getByTestId('threshold-settings-save'));
    expect(
      screen.getByText(en.timerRequestsThresholdInvalid)
    ).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();

    // Non-integer grace period refused.
    await fireEvent.changeText(screen.getByTestId('threshold-days-input'), '0');
    await fireEvent.changeText(
      screen.getByTestId('threshold-grace-period-input'),
      '2.5'
    );
    await fireEvent.press(screen.getByTestId('threshold-settings-save'));
    expect(
      screen.getByText(en.timerRequestsStatusChangeGracePeriodInvalid)
    ).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();

    // 0 days (all entries require approval) + 9 min grace period succeeds.
    await fireEvent.changeText(
      screen.getByTestId('threshold-grace-period-input'),
      '9'
    );
    await fireEvent.press(screen.getByTestId('threshold-settings-save'));
    await Promise.resolve();
    expect(onSave).toHaveBeenCalledWith({
      threshold: 0,
      statusChangeGracePeriodMinutes: 9,
    });
  });

  test('submits null threshold when Require approval is turned off, keeps text on failure, and hides settings without both rights or in personal workspace', async () => {
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('Permission revoked'))
      .mockResolvedValueOnce(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ThresholdSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          canManageRequests
          canManageWorkspaceSettings
          currentThreshold={3}
          currentStatusChangeGracePeriodMinutes={5}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Turn Require approval OFF -> days input disappears.
    await fireEvent.press(
      screen.getByTestId('threshold-require-approval-switch')
    );
    expect(screen.queryByTestId('threshold-days-input')).toBeNull();
    await fireEvent.changeText(
      screen.getByTestId('threshold-grace-period-input'),
      '11'
    );

    // Failed save keeps typed grace value and shows error banner.
    await fireEvent.press(screen.getByTestId('threshold-settings-save'));
    await Promise.resolve();
    await Promise.resolve();
    expect(
      screen.getByTestId('threshold-settings-save-error')
    ).toBeOnTheScreen();
    expect(screen.getByText('Permission revoked')).toBeOnTheScreen();
    expect(screen.getByTestId('threshold-grace-period-input').props.value).toBe(
      '11'
    );

    // Retry submits threshold: null.
    await fireEvent.press(screen.getByTestId('threshold-settings-save'));
    await Promise.resolve();
    expect(onSave).toHaveBeenLastCalledWith({
      threshold: null,
      statusChangeGracePeriodMinutes: 11,
    });

    // Missing manage_workspace_settings -> no-permission hides controls and values.
    await rerender(
      <ThemeProvider reducedMotion>
        <ThresholdSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          canManageRequests
          canManageWorkspaceSettings={false}
          currentThreshold={3}
          currentStatusChangeGracePeriodMinutes={5}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.queryByTestId('threshold-require-approval-switch')
    ).toBeNull();
    expect(screen.queryByTestId('threshold-settings-save')).toBeNull();

    // Missing manage_time_tracking_requests -> no-permission.
    await rerender(
      <ThemeProvider reducedMotion>
        <ThresholdSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          canManageRequests={false}
          canManageWorkspaceSettings
          currentThreshold={3}
          currentStatusChangeGracePeriodMinutes={5}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('threshold-settings-save')).toBeNull();

    // Personal workspace with scopeKey change -> closes open sheet and shows no-permission.
    const onCloseScope = jest.fn();
    await rerender(
      <ThemeProvider reducedMotion>
        <ThresholdSettingsSheet
          scopeKey="u-1:personal"
          visible
          locale="vi"
          canManageRequests
          canManageWorkspaceSettings
          isPersonalWorkspace
          currentThreshold={3}
          currentStatusChangeGracePeriodMinutes={5}
          onSave={onSave}
          onClose={onCloseScope}
        />
      </ThemeProvider>
    );
    expect(onCloseScope).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('threshold-settings-save')).toBeNull();
    expect(screen.getByText('Không có quyền truy cập')).toBeOnTheScreen();
  });
});
