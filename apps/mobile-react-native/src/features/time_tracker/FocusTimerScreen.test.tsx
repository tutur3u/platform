import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { FocusTimerScreen } from './FocusTimerScreen';
import type { FocusTimerSnapshot } from './types';

const idleSnapshot: FocusTimerSnapshot = {
  phase: 'idle',
  isPaused: false,
  remainingLabel: '25:00',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  cycleCurrent: 1,
  cycleTotal: 4,
  hasConflictRunning: true,
};

const activeSnapshot: FocusTimerSnapshot = {
  phase: 'focus',
  isPaused: false,
  remainingLabel: '18:45',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  cycleCurrent: 2,
  cycleTotal: 4,
  sessionTitle: 'Write tests',
  linkedTaskName: 'RN Focus Timer',
  breakTimeLabel: '05:00',
};

describe('FocusTimerScreen', () => {
  test('asks confirmation before replacing a running timer and starts after confirm', async () => {
    const onStartFocus = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-1:ws-1"
          status="ready"
          snapshot={idleSnapshot}
          onStartFocus={onStartFocus}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('25 min focus · 5 min break')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('focus-timer-start'));
    expect(screen.getByTestId('focus-timer-conflict-dialog')).toBeOnTheScreen();
    expect(onStartFocus).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Stop and start'));
    expect(onStartFocus).toHaveBeenCalledTimes(1);
  });

  test('renders countdown with valid display-xl typography, uses break duration label, and guards controls with submit lock', async () => {
    const en = getMessages('en');
    let resolvePause!: () => void;
    const onPause = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePause = resolve;
        })
    );
    const onSkip = jest.fn();
    const onStop = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-1:ws-1"
          status="ready"
          snapshot={activeSnapshot}
          onPause={onPause}
          onSkip={onSkip}
          onStop={onStop}
        />
      </ThemeProvider>
    );

    const countdown = screen.getByTestId('focus-timer-countdown');
    const flatStyle = StyleSheet.flatten(countdown.props.style);
    expect(flatStyle.fontSize).toBeGreaterThanOrEqual(32);

    expect(screen.getByText('18:45')).toBeOnTheScreen();
    expect(screen.getByText('Focus 2 of 4')).toBeOnTheScreen();
    expect(
      screen.getByText(`${en.timerBreakDuration}: 05:00`)
    ).toBeOnTheScreen();
    expect(screen.queryByText(`${en.timerShortBreak}: 05:00`)).toBeNull();

    // Double-tap Pause while in-flight fires only once.
    await fireEvent.press(screen.getByTestId('focus-timer-pause'));
    await fireEvent.press(screen.getByTestId('focus-timer-pause'));
    expect(onPause).toHaveBeenCalledTimes(1);

    resolvePause();
  });

  test('closes conflict dialog and ignores late errors when scopeKey changes, and surfaces safe server error', async () => {
    let rejectStart!: (err: Error) => void;
    const onStartFocus = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectStart = reject;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-1:ws-1"
          status="ready"
          snapshot={idleSnapshot}
          onStartFocus={onStartFocus}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('focus-timer-start'));
    await fireEvent.press(screen.getByText('Stop and start'));

    await rerender(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-2:ws-2"
          status="ready"
          snapshot={idleSnapshot}
          onStartFocus={onStartFocus}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('focus-timer-conflict-dialog')).toBeNull();

    rejectStart(new Error('Stale account error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByText('Stale account error')).toBeNull();

    // Active scope failure shows server error inside conflict dialog.
    const failingStart = jest.fn(() =>
      Promise.reject(new Error('Another session is locked'))
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-2:ws-2"
          status="ready"
          snapshot={idleSnapshot}
          onStartFocus={failingStart}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('focus-timer-start'));
    await fireEvent.press(screen.getByText('Stop and start'));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('focus-timer-conflict-error')).toBeOnTheScreen();
    expect(screen.getByText('Another session is locked')).toBeOnTheScreen();
  });

  test('hides controls when canManage=false, preserves cached snapshot offline in VI, and hides settings in no-permission', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage={false}
          snapshot={activeSnapshot}
          onPause={jest.fn()}
          onStop={jest.fn()}
          onOpenSettings={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('18:45')).toBeOnTheScreen();
    expect(screen.queryByTestId('focus-timer-pause')).toBeNull();
    expect(screen.queryByTestId('focus-timer-stop')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <FocusTimerScreen
          scopeKey="u-1:ws-1"
          status="no-permission"
          snapshot={activeSnapshot}
          onOpenSettings={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('focus-timer-settings')).toBeNull();
    expect(screen.queryByText('18:45')).toBeNull();
  });
});
