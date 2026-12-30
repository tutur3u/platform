import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ManualTimeEntryScreen } from './ManualTimeEntryScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('ManualTimeEntryScreen', () => {
  it('blocks save when end time is not after start time', async () => {
    const onSave = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <ManualTimeEntryScreen
        status="ready"
        categories={[]}
        startMs={2_000_000}
        endMs={1_000_000}
        startLabel="10:00"
        endLabel="09:00"
        onPressStartTime={jest.fn()}
        onPressEndTime={jest.fn()}
        onSave={onSave}
      />
    );

    expect(getByText('Invalid duration')).toBeTruthy();
    await fireEvent.press(getByTestId('manual-time-save'));
    expect(getByText('End time must be after start time.')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('defaults blank title to Work session and locks save during async promise', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <ManualTimeEntryScreen
        status="ready"
        offline
        categories={[{ value: 'c-1', label: 'Focus' }]}
        startMs={1_000_000}
        endMs={4_600_000}
        startLabel="09:00"
        endLabel="10:00"
        onPressStartTime={jest.fn()}
        onPressEndTime={jest.fn()}
        onSave={onSave}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('manual-time-duration').props.children).toBe('1h 0m');

    await fireEvent.press(getByTestId('manual-time-save'));
    await fireEvent.press(getByTestId('manual-time-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      title: 'Work session',
      description: '',
      categoryId: null,
      startMs: 1_000_000,
      endMs: 4_600_000,
    });

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
  });

  it('shows threshold approval warning, hydrates async defaults without clobbering edits, locks inputs while saving, and confirms discard on back', async () => {
    const onBack = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByLabelText, rerender } = await wrap(
      <ManualTimeEntryScreen
        status="loading"
        entryId="e-1"
        categories={[]}
        startMs={1_000_000}
        endMs={4_600_000}
        startLabel="09:00"
        endLabel="10:00"
        onPressStartTime={jest.fn()}
        onPressEndTime={jest.fn()}
        onSave={onSave}
        onBack={onBack}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <ManualTimeEntryScreen
          status="ready"
          entryId="e-1"
          categories={[{ value: 'c-1', label: 'Focus' }]}
          startMs={1_000_000}
          endMs={4_600_000}
          startLabel="09:00"
          endLabel="10:00"
          initialTitle="Loaded title"
          requiresApproval
          thresholdDays={3}
          onPressStartTime={jest.fn()}
          onPressEndTime={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('manual-time-threshold-banner')).toBeTruthy();
    expect(getByTestId('manual-time-title').props.value).toBe('Loaded title');

    await fireEvent.changeText(getByTestId('manual-time-title'), 'User edit');

    await rerender(
      <ThemeProvider mode="light">
        <ManualTimeEntryScreen
          status="ready"
          entryId="e-1"
          categories={[{ value: 'c-1', label: 'Focus' }]}
          startMs={1_000_000}
          endMs={4_600_000}
          startLabel="09:00"
          endLabel="10:00"
          initialTitle="Background refresh"
          requiresApproval
          thresholdDays={3}
          onPressStartTime={jest.fn()}
          onPressEndTime={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('manual-time-title').props.value).toBe('User edit');

    await fireEvent.press(getByTestId('manual-time-save'));
    expect(getByTestId('manual-time-title').props.editable).toBe(false);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('manual-time-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});
