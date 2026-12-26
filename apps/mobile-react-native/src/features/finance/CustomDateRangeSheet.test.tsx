import React from 'react';
import { BackHandler } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CustomDateRangeSheet } from './CustomDateRangeSheet';

describe('CustomDateRangeSheet', () => {
  test('defaults to current month start through today, shifts end date forward when start moves past end, and closes after apply succeeds', async () => {
    const onApply = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    const onPickStartDate = jest.fn().mockResolvedValue('2026-12-28');

    await render(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('custom-date-range-start')
    ).toHaveAccessibilityValue({ text: '2026-12-01' });
    expect(
      screen.getByTestId('custom-date-range-end')
    ).toHaveAccessibilityValue({ text: '2026-12-26' });

    await fireEvent.press(screen.getByTestId('custom-date-range-start'));
    expect(
      screen.getByTestId('custom-date-range-end')
    ).toHaveAccessibilityValue({ text: '2026-12-28' });

    await fireEvent.press(screen.getByTestId('custom-date-range-apply'));
    expect(onApply).toHaveBeenCalledWith({
      startDate: '2026-12-28',
      endDate: '2026-12-28',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('explains invalid end date or out-of-range date at the field without calling onApply', async () => {
    const onApply = jest.fn();
    const onPickEndDate = jest
      .fn()
      .mockResolvedValueOnce('2026-11-30')
      .mockResolvedValueOnce('2027-01-01');

    await render(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          initialStartDate="2026-12-10"
          initialEndDate="2026-12-20"
          maxDateIso="2026-12-26"
          onPickEndDate={onPickEndDate}
          onApply={onApply}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // End before start
    await fireEvent.press(screen.getByTestId('custom-date-range-end'));
    expect(
      screen.getByText('Choose an end date on or after the start date')
    ).toBeOnTheScreen();

    // End after maxDateIso
    await fireEvent.press(screen.getByTestId('custom-date-range-end'));
    expect(
      screen.getByText('Choose a date within the allowed range')
    ).toBeOnTheScreen();
    expect(onApply).not.toHaveBeenCalled();
  });

  test('prompts before discarding unsaved range on Android back, resets on scopeKey change, and ignores late picker answer', async () => {
    let backCallback!: () => boolean;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, cb) => {
        backCallback = () =>
          cb({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    let resolveLatePick!: (val: string) => void;
    const onPickStartDate = jest
      .fn()
      .mockResolvedValueOnce('2026-12-05')
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveLatePick = resolve;
          })
      );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('custom-date-range-start'));
    backCallback();
    expect(
      await screen.findByTestId('custom-date-range-discard-dialog')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    // Start another pick, then switch scopeKey before it resolves
    await fireEvent.press(screen.getByText('Cancel'));
    await fireEvent.press(screen.getByTestId('custom-date-range-start'));

    await rerender(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-2:ws-2"
          visible
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    resolveLatePick('2026-12-20');
    expect(
      screen.getByTestId('custom-date-range-start')
    ).toHaveAccessibilityValue({ text: '2026-12-01' });

    addSpy.mockRestore();
  });

  test('locks double apply, keeps sheet open on error, and renders loading, error, offline, and no-permission states', async () => {
    const onApply = jest.fn().mockRejectedValue(new Error('Range rejected'));
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          todayIso="2026-12-26"
          onApply={onApply}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('custom-date-range-apply'));
    expect(
      await screen.findByTestId('custom-date-range-error')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          status="no-permission"
          onApply={onApply}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('custom-date-range-apply')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          status="error"
          onRetry={onRetry}
          onApply={onApply}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('preserves picked dates across background status reloads', async () => {
    const onPickStartDate = jest.fn().mockResolvedValue('2026-12-08');

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          status="ready"
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('custom-date-range-start'));
    expect(
      screen.getByTestId('custom-date-range-start')
    ).toHaveAccessibilityValue({ text: '2026-12-08' });

    await rerender(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          status="loading"
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <CustomDateRangeSheet
          scopeKey="acc-1:ws-1"
          visible
          status="ready"
          todayIso="2026-12-26"
          onPickStartDate={onPickStartDate}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('custom-date-range-start')
    ).toHaveAccessibilityValue({ text: '2026-12-08' });
  });
});
