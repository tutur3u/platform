import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { lightTheme, ThemeProvider } from '../../ui';
import { computeFocusRingAngles, FocusTimerRing } from './FocusTimerRing';
import { TimeActivityHeatmap } from './TimeActivityHeatmap';
import type { TimeHeatmapActivityDay } from './partsTypes';

const sampleActivity: TimeHeatmapActivityDay[] = [
  { dateKey: '2026-12-20', durationSeconds: 3600, sessions: 2 },
  { dateKey: '2026-12-24', durationSeconds: 7200, sessions: 3 },
  { dateKey: '2026-11-10', durationSeconds: 1800, sessions: 1 },
];

describe('TimeActivityHeatmap and FocusTimerRing', () => {
  test('switches across all 4 heatmap view modes, drills into days, respects firstDayOfWeek, and resets on scopeKey change', async () => {
    const onViewModeChange = jest.fn();
    const onSelectDate = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeActivityHeatmap
          scopeKey="u-1:ws-1"
          timeZone="UTC"
          userFirstDayOfWeek="monday"
          now={() => new Date('2026-12-25T12:00:00Z')}
          dailyActivity={sampleActivity}
          onViewModeChange={onViewModeChange}
          onSelectDate={onSelectDate}
        />
      </ThemeProvider>
    );

    // Hybrid mode renders both year overview and monthly calendar.
    expect(screen.getByTestId('time-heatmap-year-overview')).toBeOnTheScreen();
    expect(screen.getByTestId('time-heatmap-calendar-view')).toBeOnTheScreen();
    expect(screen.getByTestId('time-heatmap-month-total')).toHaveTextContent(
      '3h 0m'
    );
    expect(screen.getByTestId('time-heatmap-month-sessions')).toHaveTextContent(
      '5'
    );
    expect(
      screen.getByTestId('time-heatmap-month-active-days')
    ).toHaveTextContent('2');

    // Tap day -> navigates to history date.
    await fireEvent.press(
      screen.getByTestId('time-heatmap-cal-day-2026-12-24')
    );
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-24');

    // Level-0 calendar day uses surfaceSunken.
    const emptyDay = screen.getByTestId('time-heatmap-cal-day-2026-12-21');
    expect(StyleSheet.flatten(emptyDay.props.style).backgroundColor).toBe(
      lightTheme.colors.surfaceSunken
    );

    // Tap November bar in year overview -> switches monthly calendar to November.
    await fireEvent.press(screen.getByTestId('time-heatmap-month-bar-2026-11'));
    expect(screen.getByTestId('time-heatmap-month-total')).toHaveTextContent(
      '30m'
    );

    // Switch mode to original -> 53-week grid + legend.
    await fireEvent.press(screen.getByTestId('time-heatmap-mode-trigger'));
    await fireEvent.press(
      screen.getByTestId('time-heatmap-mode-option-original')
    );
    expect(onViewModeChange).toHaveBeenCalledWith('original');
    expect(screen.getByTestId('time-heatmap-original-view')).toBeOnTheScreen();

    // Switch mode to calendarOnly.
    await fireEvent.press(screen.getByTestId('time-heatmap-mode-trigger'));
    await fireEvent.press(
      screen.getByTestId('time-heatmap-mode-option-calendarOnly')
    );
    expect(screen.queryByTestId('time-heatmap-year-overview')).toBeNull();
    expect(screen.getByTestId('time-heatmap-calendar-view')).toBeOnTheScreen();

    // Switch mode to compactCards.
    await fireEvent.press(screen.getByTestId('time-heatmap-mode-trigger'));
    await fireEvent.press(
      screen.getByTestId('time-heatmap-mode-option-compactCards')
    );
    expect(screen.getByTestId('time-heatmap-compact-view')).toBeOnTheScreen();
    expect(
      screen.getByTestId('time-heatmap-compact-card-2026-12')
    ).toBeOnTheScreen();

    // scopeKey change resets mode/month back to initialMode (hybrid) and current month.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeActivityHeatmap
          scopeKey="u-2:ws-2"
          timeZone="UTC"
          now={() => new Date('2026-12-25T12:00:00Z')}
          dailyActivity={sampleActivity}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-heatmap-year-overview')).toBeOnTheScreen();
    expect(screen.getByTestId('time-heatmap-month-total')).toHaveTextContent(
      '3h 0m'
    );
  });

  test('TimeActivityHeatmap handles offline, error with retry, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeActivityHeatmap
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          locale="vi"
          now={() => new Date('2026-12-25T12:00:00Z')}
          dailyActivity={sampleActivity}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeActivityHeatmap
          scopeKey="u-1:ws-1"
          status="error"
          dailyActivity={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeActivityHeatmap
          scopeKey="u-1:ws-1"
          status="no-permission"
          dailyActivity={sampleActivity}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-heatmap-mode-trigger')).toBeNull();
    expect(screen.queryByTestId('time-heatmap-calendar-view')).toBeNull();
  });

  test('FocusTimerRing computes whole-second progress, exposes progressbar semantics, and uses phase colors', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FocusTimerRing
          phase="focus"
          remainingSeconds={750}
          totalSeconds={1500}
          remainingLabel="12:30"
          phaseLabel="Focus time"
        />
      </ThemeProvider>
    );

    const ring = screen.getByTestId('focus-timer-ring');
    expect(ring.props.accessibilityRole).toBe('progressbar');
    expect(ring.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 50,
    });
    expect(screen.getByTestId('focus-timer-ring-countdown')).toHaveTextContent(
      '12:30'
    );
    expect(screen.getByTestId('focus-timer-ring-arc-right')).toBeOnTheScreen();
    expect(screen.queryByTestId('focus-timer-ring-arc-left')).toBeNull();

    // Past 50% on shortBreak renders both semicircle arcs using Sorbet green ink.
    await rerender(
      <ThemeProvider reducedMotion>
        <FocusTimerRing
          phase="shortBreak"
          remainingSeconds={60}
          totalSeconds={300}
          remainingLabel="01:00"
          phaseLabel="Short break"
        />
      </ThemeProvider>
    );
    const updatedRing = screen.getByTestId('focus-timer-ring');
    expect(updatedRing.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 80,
    });
    expect(screen.getByTestId('focus-timer-ring-arc-left')).toBeOnTheScreen();
    expect(
      StyleSheet.flatten(
        screen.getByTestId('focus-timer-ring-arc-left').props.style
      ).borderLeftColor
    ).toBe(lightTheme.hues.green.ink);
  });

  test('FocusTimerRing arc rotation angles match 12-o-clock clockwise progress at 0%, 25%, 50%, 75%, and 100%', async () => {
    expect(computeFocusRingAngles(0)).toEqual({
      rightDeg: -135,
      leftDeg: -135,
    });
    expect(computeFocusRingAngles(0.25)).toEqual({
      rightDeg: -45,
      leftDeg: -135,
    });
    expect(computeFocusRingAngles(0.5)).toEqual({
      rightDeg: 45,
      leftDeg: -135,
    });
    expect(computeFocusRingAngles(0.75)).toEqual({
      rightDeg: 45,
      leftDeg: -45,
    });
    expect(computeFocusRingAngles(1)).toEqual({ rightDeg: 45, leftDeg: 45 });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FocusTimerRing
          progress={0}
          phase="focus"
          remainingLabel="25:00"
          phaseLabel="Focus time"
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('focus-timer-ring-arc-right')).toBeNull();
    expect(screen.queryByTestId('focus-timer-ring-arc-left')).toBeNull();

    const cases = [
      { progress: 0.25, right: '-45deg', left: null },
      { progress: 0.5, right: '45deg', left: null },
      { progress: 0.75, right: '45deg', left: '-45deg' },
      { progress: 1, right: '45deg', left: '45deg' },
    ] as const;

    for (const item of cases) {
      await rerender(
        <ThemeProvider reducedMotion>
          <FocusTimerRing
            progress={item.progress}
            phase="focus"
            remainingLabel="10:00"
            phaseLabel="Focus time"
          />
        </ThemeProvider>
      );
      expect(
        StyleSheet.flatten(
          screen.getByTestId('focus-timer-ring-arc-right').props.style
        ).transform
      ).toEqual([{ rotate: item.right }]);

      if (item.left === null) {
        expect(screen.queryByTestId('focus-timer-ring-arc-left')).toBeNull();
      } else {
        expect(
          StyleSheet.flatten(
            screen.getByTestId('focus-timer-ring-arc-left').props.style
          ).transform
        ).toEqual([{ rotate: item.left }]);
      }
    }
  });
});
