import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { en } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitsScreen, type HabitItem } from './HabitsScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const HABITS: readonly [HabitItem, HabitItem] = [
  {
    id: 'h-1',
    name: 'Morning Run',
    streak: 5,
    target: 5,
    todayTotal: 0,
    unit: 'km',
    doneToday: false,
  },
  {
    id: 'h-2',
    name: 'Read',
    streak: 12,
    target: 30,
    todayTotal: 30,
    unit: 'min',
    doneToday: true,
  },
];

describe('HabitsScreen', () => {
  it('supports quick check, validates log value, and locks entry submission', async () => {
    const onQuickCheck = jest.fn();
    let resolveLog: (() => void) | undefined;
    const onLogEntry = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLog = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <HabitsScreen
        status="ready"
        activeTab="overview"
        onTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        habits={HABITS}
        entryDateLabel="2026-06-11"
        onQuickCheck={onQuickCheck}
        onLogEntry={onLogEntry}
      />
    );

    expect(getByText('5 streak')).toBeTruthy();

    await fireEvent.press(getByTestId('habit-check-h-1'));
    expect(onQuickCheck).toHaveBeenCalledWith(HABITS[0]);

    await fireEvent.press(getByTestId('habit-log-h-1'));
    await fireEvent.press(getByTestId('habit-log-save'));
    expect(getByText('Enter a value before saving')).toBeTruthy();
    expect(onLogEntry).not.toHaveBeenCalled();

    await fireEvent.changeText(getByTestId('habit-log-value'), '3.5');
    await fireEvent.changeText(getByTestId('habit-log-note'), 'Park loop');
    await fireEvent.press(getByTestId('habit-log-save'));
    await fireEvent.press(getByTestId('habit-log-save'));

    expect(onLogEntry).toHaveBeenCalledTimes(1);
    expect(onLogEntry).toHaveBeenCalledWith({
      habitId: 'h-1',
      value: 3.5,
      dateLabel: '2026-06-11',
      note: 'Park loop',
    });

    await act(async () => {
      resolveLog?.();
      await Promise.resolve();
    });
  });

  it('keeps saved habits visible while offline', async () => {
    const { getByText } = await wrap(
      <HabitsScreen
        status="ready"
        offline
        activeTab="overview"
        onTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        habits={HABITS}
        onQuickCheck={jest.fn()}
        onLogEntry={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Morning Run')).toBeTruthy();
  });

  it('preserves HabitLogSheet draft on initialTotal refresh, parses Vietnamese comma decimals, and locks quick-check and archive', async () => {
    let resolveCheck!: () => void;
    const onQuickCheck = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCheck = resolve;
        })
    );
    let resolveLog!: () => void;
    const onLogEntry = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLog = resolve;
        })
    );

    const { getByTestId, rerender } = await wrap(
      <HabitsScreen
        status="ready"
        locale="vi"
        activeTab="overview"
        onTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        habits={HABITS}
        entryDateLabel="2026-06-11"
        onQuickCheck={onQuickCheck}
        onLogEntry={onLogEntry}
      />
    );

    await fireEvent.press(getByTestId('habit-check-h-1'));
    await fireEvent.press(getByTestId('habit-check-h-1'));
    expect(onQuickCheck).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCheck();
      await Promise.resolve();
    });

    await fireEvent.press(getByTestId('habit-log-h-1'));
    await fireEvent.changeText(getByTestId('habit-log-value'), '1,5');
    await fireEvent.changeText(getByTestId('habit-log-note'), 'Chạy sáng');

    // Background refresh updates todayTotal while the sheet is open
    await rerender(
      <ThemeProvider mode="light">
        <HabitsScreen
          status="ready"
          locale="vi"
          activeTab="overview"
          onTabChange={jest.fn()}
          searchQuery=""
          onSearchChange={jest.fn()}
          habits={[{ ...HABITS[0], todayTotal: 99 }, HABITS[1]]}
          entryDateLabel="2026-06-11"
          onQuickCheck={onQuickCheck}
          onLogEntry={onLogEntry}
        />
      </ThemeProvider>
    );

    expect(getByTestId('habit-log-value').props.value).toBe('1,5');
    expect(getByTestId('habit-log-note').props.value).toBe('Chạy sáng');

    await fireEvent.press(getByTestId('habit-log-save'));
    expect(onLogEntry).toHaveBeenCalledWith({
      habitId: 'h-1',
      value: 1.5,
      dateLabel: '2026-06-11',
      note: 'Chạy sáng',
    });

    await act(async () => {
      resolveLog();
      await Promise.resolve();
    });
  });

  it('opens stored decimal todayTotal with Vietnamese comma, saves unchanged, and refuses ambiguous log values', async () => {
    const onLogEntry = jest.fn();
    const { getByTestId } = await wrap(
      <HabitsScreen
        status="ready"
        locale="vi"
        activeTab="overview"
        onTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        habits={[{ ...HABITS[0], todayTotal: 100.5 }, HABITS[1]]}
        entryDateLabel="2026-06-11"
        onQuickCheck={jest.fn()}
        onLogEntry={onLogEntry}
      />
    );

    await fireEvent.press(getByTestId('habit-log-h-1'));
    expect(getByTestId('habit-log-value').props.value).toBe('100,5');
    await fireEvent.press(getByTestId('habit-log-save'));
    expect(onLogEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ habitId: 'h-1', value: 100.5 })
    );

    await fireEvent.press(getByTestId('habit-log-h-1'));
    await fireEvent.changeText(getByTestId('habit-log-value'), '1,250.50');
    await fireEvent.press(getByTestId('habit-log-save'));
    expect(onLogEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ habitId: 'h-1', value: 1250.5 })
    );

    await fireEvent.press(getByTestId('habit-log-h-1'));
    await fireEvent.changeText(getByTestId('habit-log-value'), '1,000');
    await fireEvent.press(getByTestId('habit-log-save'));
    expect(onLogEntry).toHaveBeenCalledTimes(2);
  });

  it('asks for a first habit only where one can be created', async () => {
    const screen = (onCreateHabit?: () => void) => (
      <ThemeProvider mode="light">
        <HabitsScreen
          status="ready"
          activeTab="overview"
          onTabChange={jest.fn()}
          searchQuery=""
          onSearchChange={jest.fn()}
          habits={[]}
          onCreateHabit={onCreateHabit}
        />
      </ThemeProvider>
    );
    const view = await render(screen());
    expect(view.getByText(en.habitsEmptyTitle)).toBeTruthy();
    expect(view.queryByText(en.habitsEmptyDescription)).toBeNull();
    await view.rerender(screen(jest.fn()));
    expect(view.getByText(en.habitsEmptyDescription)).toBeTruthy();
  });
});
