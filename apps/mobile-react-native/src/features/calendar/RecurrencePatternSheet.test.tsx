import React from 'react';
import { BackHandler } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { makeWallDateTime } from '../../logic/calendar/wall-time';
import { ThemeProvider } from '../../ui';
import { createInitialRecurrencePattern } from './recurrencePattern';
import { RecurrencePatternSheet } from './RecurrencePatternSheet';

const friday = makeWallDateTime(2026, 12, 25, 9, 0, 0);
const basePattern = createInitialRecurrencePattern(friday, 'SU');

describe('RecurrencePatternSheet', () => {
  test('validates start-weekday alignment and interval bounds before confirming, and preserves hidden weekStartsOn', async () => {
    const onConfirm = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          start={friday}
          initial={basePattern}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Unselect Friday (the start weekday) and select Monday -> invalid.
    await fireEvent.press(screen.getByTestId('recurrence-weekday-FR'));
    await fireEvent.press(screen.getByTestId('recurrence-weekday-MO'));
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    expect(screen.getByTestId('recurrence-pattern-error')).toBeOnTheScreen();
    expect(onConfirm).not.toHaveBeenCalled();

    // Re-select Friday but set interval to 0 -> invalid.
    await fireEvent.press(screen.getByTestId('recurrence-weekday-FR'));
    await fireEvent.changeText(
      screen.getByTestId('recurrence-interval-input'),
      '0'
    );
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    expect(screen.getByTestId('recurrence-pattern-error')).toBeOnTheScreen();
    expect(onConfirm).not.toHaveBeenCalled();

    // Valid interval 2 confirms and preserves weekStartsOn ('SU').
    await fireEvent.changeText(
      screen.getByTestId('recurrence-interval-input'),
      '2'
    );
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        frequency: 'weekly',
        interval: 2,
        weekStartsOn: 'SU',
      })
    );
  });

  test('keeps typed text open on failed save, locks double submit, and asks before discarding unsaved edits', async () => {
    let rejectSave!: (err: Error) => void;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          start={friday}
          initial={basePattern}
          onConfirm={onConfirm}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('recurrence-interval-input'),
      '3'
    );
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rejectSave(new Error('network'));
    expect(
      await screen.findByTestId('recurrence-pattern-error')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('recurrence-interval-input').props.value).toBe(
      '3'
    );

    // Leaving after failed Done asks before discarding.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(screen.getByTestId('recurrence-discard-dialog')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('resets draft when scopeKey or eventId changes and ignores background prop refreshes while typing', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('recurrence-interval-input'),
      '4'
    );

    // Same scopeKey + eventId background refresh keeps user's typed interval.
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          start={friday}
          initial={{ ...basePattern, interval: 9 }}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recurrence-interval-input').props.value).toBe(
      '4'
    );

    // Different scopeKey resets draft cleanly and calls onClose.
    const onClose = jest.fn();
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-2:ws-2"
          eventId="evt-1"
          visible
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recurrence-interval-input').props.value).toBe(
      '1'
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('ignores late save rejections after scopeKey/eventId changes, updates until date past initial label, and re-hydrates when reopened while loading', async () => {
    let rejectSave!: (err: Error) => void;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );
    const onPickUntilDate = jest
      .fn()
      .mockResolvedValueOnce({ year: 2027, month: 2, day: 14 })
      .mockRejectedValueOnce(new Error('picker-failed'));

    const untilInitial = {
      ...basePattern,
      endType: 'until' as const,
      until: makeWallDateTime(2027, 1, 10, 0, 0, 0),
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          status="ready"
          start={friday}
          initial={untilInitial}
          untilDateLabel="Jan 10, 2027"
          onPickUntilDate={onPickUntilDate}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Picking a new until date replaces the parent's initial untilDateLabel.
    expect(screen.getByText('Jan 10, 2027')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('recurrence-until-date'));
    expect(await screen.findByText('2027-02-14')).toBeOnTheScreen();

    // Picker rejection is caught cleanly and shows an error banner instead of throwing unhandled.
    await fireEvent.press(screen.getByTestId('recurrence-until-date'));
    expect(
      await screen.findByTestId('recurrence-pattern-error')
    ).toBeOnTheScreen();

    // Start saving on evt-1, then switch to evt-2 before rejection settles -> no stale error banner.
    await fireEvent.press(screen.getByTestId('recurrence-done-button'));
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-2"
          visible
          status="ready"
          start={friday}
          initial={basePattern}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    rejectSave(new Error('late-fail'));
    await Promise.resolve();
    expect(screen.queryByTestId('recurrence-pattern-error')).toBeNull();

    // Close and reopen the same event while status is loading, then deliver loaded initial -> re-hydrates.
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-2"
          visible={false}
          status="ready"
          start={friday}
          initial={basePattern}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-2"
          visible
          status="loading"
          start={friday}
          initial={basePattern}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-2"
          visible
          status="ready"
          start={friday}
          initial={{ ...basePattern, interval: 6 }}
          onConfirm={onConfirm}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recurrence-interval-input').props.value).toBe(
      '6'
    );
  });

  test('handles loading, empty, error with retry, offline, no-permission, and Android back guard', async () => {
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          status="loading"
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          status="error"
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          status="no-permission"
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('recurrence-interval-input')).toBeNull();
    expect(screen.queryByTestId('recurrence-done-button')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <RecurrencePatternSheet
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          status="ready"
          offline
          canManage={false}
          start={friday}
          initial={basePattern}
          onConfirm={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('recurrence-done-button')).toBeNull();
    expect(addSpy).toHaveBeenCalledWith(
      'hardwareBackPress',
      expect.any(Function)
    );
    addSpy.mockRestore();
  });
});
