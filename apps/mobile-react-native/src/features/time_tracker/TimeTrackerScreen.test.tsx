import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TimeTrackerScreen, type TimeSessionItem } from './TimeTrackerScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MIN = 60_000;
const HOUR = 60 * MIN;

const SESSIONS: TimeSessionItem[] = [
  {
    id: 'ts-1',
    title: 'Design review',
    categoryName: 'Design',
    durationMs: 75 * MIN,
    timeRangeLabel: '09:00 - 10:30',
  },
  {
    id: 'ts-2',
    title: 'Active focus',
    categoryName: 'Engineering',
    durationMs: 30 * MIN,
    timeRangeLabel: '11:00 - Running',
  },
];

describe('TimeTrackerScreen', () => {
  it('displays break-aware totals and session durations from logic, shows categoryName, and locks timer start', async () => {
    let resolveStart!: () => void;
    const onStartTimer = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        })
    );
    const { getByTestId, getByText } = await wrap(
      <TimeTrackerScreen
        status="ready"
        todayTotalMs={105 * MIN}
        weekTotalMs={5 * HOUR + 15 * MIN}
        runningTimer={null}
        sessions={SESSIONS}
        categories={[{ value: 'dev', label: 'Development' }]}
        onStartTimer={onStartTimer}
      />
    );

    expect(getByTestId('timer-today-total').props.children).toBe('1h 45m');
    expect(getByTestId('timer-week-total').props.children).toBe('5h 15m');
    expect(getByTestId('timer-session-duration-ts-1').props.children).toBe(
      '1h 15m'
    );
    expect(getByText('Design')).toBeTruthy();

    await fireEvent.changeText(getByTestId('timer-title-input'), 'Write tests');
    await fireEvent.press(getByTestId('timer-start'));
    await fireEvent.press(getByTestId('timer-start'));
    expect(onStartTimer).toHaveBeenCalledTimes(1);
    expect(onStartTimer).toHaveBeenCalledWith({
      title: 'Write tests',
      categoryId: null,
    });

    await act(async () => {
      resolveStart();
      await Promise.resolve();
    });
  });

  it('shows running controls with submit locks, keeps saved sessions visible offline, and locks delete', async () => {
    let resolveStop!: () => void;
    const onStopTimer = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        })
    );
    let resolveDelete!: () => void;
    const onDeleteSession = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    const { getByText, getByTestId } = await wrap(
      <TimeTrackerScreen
        status="ready"
        offline
        todayTotalMs={2 * HOUR}
        weekTotalMs={2 * HOUR}
        runningTimer={{
          id: 'ts-2',
          title: 'Active focus',
          elapsedMs: 1_800_000,
          paused: false,
        }}
        sessions={SESSIONS}
        categories={[]}
        onStartTimer={jest.fn()}
        onStopTimer={onStopTimer}
        onDeleteSession={onDeleteSession}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('timer-elapsed').props.children).toBe('00:30:00');
    expect(getByText('Design review')).toBeTruthy();

    await fireEvent.press(getByTestId('timer-stop'));
    await fireEvent.press(getByTestId('timer-stop'));
    expect(onStopTimer).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStop();
      await Promise.resolve();
    });

    await fireEvent.press(getByTestId('timer-session-delete-ts-1'));
    await fireEvent.press(getByText('Delete'));
    await fireEvent.press(getByText('Delete'));
    expect(onDeleteSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });
  });
});
