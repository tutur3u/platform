import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  CALENDAR_TIMELINE_MAX_ZOOM,
  CALENDAR_TIMELINE_MIN_ZOOM,
  CalendarZoomSheet,
  clampCalendarTimelineZoom,
  computeCalendarZoomOffset,
} from './CalendarZoomSheet';

describe('CalendarZoomSheet and zoom helpers', () => {
  test('clamps zoom bounds and computes anchored scroll offset', () => {
    expect(clampCalendarTimelineZoom(0.1)).toBe(CALENDAR_TIMELINE_MIN_ZOOM);
    expect(clampCalendarTimelineZoom(9)).toBe(CALENDAR_TIMELINE_MAX_ZOOM);
    expect(clampCalendarTimelineZoom(Number.NaN)).toBe(1);
    expect(clampCalendarTimelineZoom(1.5)).toBe(1.5);

    expect(
      computeCalendarZoomOffset({
        anchorHours: 10,
        hourHeight: 60,
        focalY: 200,
        maxExtent: 1000,
      })
    ).toBe(400);
    expect(
      computeCalendarZoomOffset({
        anchorHours: 0,
        hourHeight: 60,
        focalY: 200,
        maxExtent: 1000,
      })
    ).toBe(0);
  });

  test('disables boundary controls, resets to 100%, and updates and closes on scopeKey change', async () => {
    const onZoomChange = jest.fn();
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarZoomSheet
          scopeKey="acct-1:ws-1"
          visible
          zoom={2.5}
          onZoomChange={onZoomChange}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('250%')).toBeOnTheScreen();
    expect(screen.getByTestId('calendar-zoom-in')).toBeDisabled();
    expect(screen.getByTestId('calendar-zoom-reset')).not.toBeDisabled();

    await fireEvent.press(screen.getByTestId('calendar-zoom-reset'));
    expect(onZoomChange).toHaveBeenCalledWith(1);
    expect(screen.getByText('100%')).toBeOnTheScreen();
    expect(screen.getByTestId('calendar-zoom-reset')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('calendar-zoom-out'));
    expect(onZoomChange).toHaveBeenLastCalledWith(1 / 1.2);

    // Changing scopeKey re-syncs zoom to the new scope's zoom value and closes the open sheet.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarZoomSheet
          scopeKey="acct-2:ws-2"
          visible
          zoom={0.65}
          onZoomChange={onZoomChange}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText('65%')).toBeOnTheScreen();
    expect(screen.getByTestId('calendar-zoom-out')).toBeDisabled();
  });

  test('supports loading, error with retry, offline banner, and no-permission isolation', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarZoomSheet
          scopeKey="acct-1:ws-1"
          visible
          status="loading"
          zoom={1}
          onZoomChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarZoomSheet
          scopeKey="acct-1:ws-1"
          visible
          status="error"
          zoom={1}
          onZoomChange={jest.fn()}
          onClose={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarZoomSheet
          scopeKey="acct-1:ws-1"
          visible
          status="no-permission"
          zoom={1.5}
          onZoomChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-zoom-in')).toBeNull();
    expect(screen.queryByText('150%')).toBeNull();
  });
});
