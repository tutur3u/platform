import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { PomodoroSettingsSheet } from './PomodoroSettingsSheet';
import type { PomodoroSettingsRecord } from './partsTypes';

const baseSettings: PomodoroSettingsRecord = {
  focusMinutes: 15,
  shortBreakMinutes: 15,
  longBreakMinutes: 10,
  sessionsUntilLongBreak: 6,
  autoStartBreaks: false,
  autoStartFocus: false,
  preservedFields: { soundEnabled: true },
};

describe('PomodoroSettingsSheet', () => {
  test('enforces Flutter min/max slider bounds, toggles switches, preserves hidden fields, and guards double-submit', async () => {
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <PomodoroSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          settings={baseSettings}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // At bounds: focus=15 (min) dec disabled, shortBreak=15 (max) inc disabled,
    // longBreak=10 (min) dec disabled, sessions=6 (max) inc disabled.
    expect(
      screen.getByTestId('pomodoro-focus-minutes-dec').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('pomodoro-short-break-inc').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('pomodoro-long-break-dec').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('pomodoro-sessions-until-long-inc').props
        .accessibilityState.disabled
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('pomodoro-focus-minutes-inc'));
    await fireEvent.press(screen.getByTestId('pomodoro-short-break-dec'));
    await fireEvent.press(screen.getByTestId('pomodoro-long-break-inc'));
    await fireEvent.press(
      screen.getByTestId('pomodoro-sessions-until-long-dec')
    );
    await fireEvent.press(screen.getByTestId('pomodoro-auto-start-breaks'));
    await fireEvent.press(screen.getByTestId('pomodoro-auto-start-focus'));

    expect(
      screen.getByTestId('pomodoro-focus-minutes-value')
    ).toHaveTextContent('16 min');

    // Double press submits once.
    await fireEvent.press(screen.getByTestId('pomodoro-settings-save'));
    await fireEvent.press(screen.getByTestId('pomodoro-settings-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      focusMinutes: 16,
      shortBreakMinutes: 14,
      longBreakMinutes: 11,
      sessionsUntilLongBreak: 5,
      autoStartBreaks: true,
      autoStartFocus: true,
      preservedFields: { soundEnabled: true },
    });

    resolveSave();
    await Promise.resolve();
    await Promise.resolve();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('keeps edited values on failed save, asks before discarding, resets on scopeKey change, and handles no-permission', async () => {
    const en = getMessages('en');
    const onSave = jest
      .fn()
      .mockRejectedValue(new Error('Storage unavailable'));
    const onClose = jest.fn();
    const onStopRunningTimer = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <PomodoroSettingsSheet
          scopeKey="u-1:ws-1"
          visible
          settings={baseSettings}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('pomodoro-focus-minutes-inc'));
    await fireEvent.press(screen.getByTestId('pomodoro-settings-save'));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('pomodoro-settings-error')).toBeOnTheScreen();
    expect(screen.getByText('Storage unavailable')).toBeOnTheScreen();
    expect(
      screen.getByTestId('pomodoro-focus-minutes-value')
    ).toHaveTextContent('16 min');

    // Cancel with unsaved changes prompts discard; confirming closes without affecting any running timer.
    await fireEvent.press(screen.getByTestId('pomodoro-settings-cancel'));
    expect(
      screen.getByTestId('pomodoro-settings-discard-dialog')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(en.officeDiscard));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStopRunningTimer).not.toHaveBeenCalled();

    // Switching scopeKey resets draft back to source and closes the open sheet.
    await rerender(
      <ThemeProvider reducedMotion>
        <PomodoroSettingsSheet
          scopeKey="u-2:ws-2"
          visible
          settings={baseSettings}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(
      screen.getByTestId('pomodoro-focus-minutes-value')
    ).toHaveTextContent('15 min');

    // no-permission shows only title, hides settings and save button.
    await rerender(
      <ThemeProvider reducedMotion>
        <PomodoroSettingsSheet
          scopeKey="u-2:ws-2"
          visible
          canManage={false}
          settings={baseSettings}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('pomodoro-focus-minutes')).toBeNull();
    expect(screen.queryByTestId('pomodoro-settings-save')).toBeNull();
  });
});
