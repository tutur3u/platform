import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { parseBoundedAmount, TasksProgressScreen } from './TasksProgressScreen';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const METRICS = [
  { id: 'm-1', name: 'Story points', unit: 'pts', aggregation: 'sum' as const },
  {
    id: 'm-2',
    name: 'Completion %',
    unit: '%',
    aggregation: 'latest_total' as const,
  },
];

const ENTRIES = [
  {
    id: 'e-1',
    metricName: 'Story points',
    dateLabel: 'Dec 25',
    note: 'Sprint close',
    valueLabel: '+5',
  },
];

const GOALS = [{ id: 'g-1', name: 'Q4 Velocity', progressLabel: '40 / 50' }];

const LEADERBOARDS = [
  {
    id: 'b-1',
    boardName: 'Core Team',
    members: [{ id: 'u-1', rank: 1, name: 'An', valueLabel: '40 pts' }],
  },
];

describe('TasksProgressScreen', () => {
  it('switches between entries, goals, and leaderboard tabs', async () => {
    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="ready"
        metrics={METRICS}
        entries={ENTRIES}
        goals={GOALS}
        leaderboards={LEADERBOARDS}
      />
    );

    expect(screen.getByTestId('progress-entry-e-1')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('tasks-progress-tabs-goals'));
    expect(screen.getByTestId('progress-goal-g-1')).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('tasks-progress-tabs-leaderboard')
    );
    expect(screen.getByTestId('progress-member-u-1')).toBeTruthy();
  });

  it('parses English thousands and Vietnamese decimals without corrupting values', () => {
    expect(parseBoundedAmount('1,200', 'en')).toBe(1200);
    expect(parseBoundedAmount('1,200.5', 'en')).toBe(1200.5);
    expect(parseBoundedAmount('100,50', 'en')).toBe(100.5);
    expect(parseBoundedAmount('100.50', 'en')).toBe(100.5);
    expect(parseBoundedAmount('1.250,50', 'en')).toBe(1250.5);
    expect(parseBoundedAmount('1,250.50', 'en')).toBe(1250.5);
    expect(parseBoundedAmount('-2,5', 'en')).toBe(-2.5);
    expect(parseBoundedAmount('1.000,5', 'vi')).toBe(1000.5);
    expect(parseBoundedAmount('1.200', 'vi')).toBe(1200);
    expect(parseBoundedAmount('100,50', 'vi')).toBe(100.5);
    expect(parseBoundedAmount('100.50', 'vi')).toBe(100.5);
    expect(parseBoundedAmount('1.250,50', 'vi')).toBe(1250.5);
    expect(parseBoundedAmount('1,250.50', 'vi')).toBe(1250.5);
    expect(parseBoundedAmount('50,000', 'en')).toBe(50000);
    expect(parseBoundedAmount('50.000', 'vi')).toBe(50000);
    // Ambiguous 1-vs-1,000 quantities are refused, never turned into 1.25 or 50.
    expect(parseBoundedAmount('1.250', 'en')).toBeNull();
    expect(parseBoundedAmount('1,000', 'vi')).toBeNull();
    expect(parseBoundedAmount('50.000', 'en')).toBeNull();
    expect(parseBoundedAmount('50,000', 'vi')).toBeNull();
    expect(parseBoundedAmount('0', 'en')).toBeNull();
    expect(parseBoundedAmount('0.001', 'en')).toBeNull();
    expect(parseBoundedAmount('1,2,3', 'en')).toBeNull();
  });

  it('displays selected metric unit, preserves typed draft when metrics refresh reorders items, and submits 1,200 as 1200', async () => {
    const onQuickLog = jest.fn();
    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="ready"
        metrics={METRICS}
        entries={ENTRIES}
        goals={GOALS}
        leaderboards={LEADERBOARDS}
        onQuickLog={onQuickLog}
      />
    );

    await fireEvent.press(screen.getByTestId('tasks-progress-quick-log'));
    expect(screen.getByText('Amount (pts)')).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('tasks-progress-amount-input'),
      '1,200'
    );
    await fireEvent.changeText(
      screen.getByTestId('tasks-progress-note-input'),
      'Keep my note'
    );

    // Background refresh prepends a new metric at index 0.
    const refreshedMetrics = [
      {
        id: 'm-0',
        name: 'Bugs closed',
        unit: 'bugs',
        aggregation: 'sum' as const,
      },
      ...METRICS,
    ];
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TasksProgressScreen
          scopeKey="u-1:ws-1"
          status="ready"
          metrics={refreshedMetrics}
          entries={ENTRIES}
          goals={GOALS}
          leaderboards={LEADERBOARDS}
          onQuickLog={onQuickLog}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('tasks-progress-amount-input').props.value).toBe(
      '1,200'
    );
    expect(screen.getByTestId('tasks-progress-note-input').props.value).toBe(
      'Keep my note'
    );

    await fireEvent.press(screen.getByTestId('tasks-progress-save'));
    expect(onQuickLog).toHaveBeenCalledWith({
      metricId: 'm-1',
      value: 1200,
      mode: 'delta',
      note: 'Keep my note',
    });
  });

  it('disables inputs, metric select, and dismissal while quick log save is in flight', async () => {
    const en = getMessages('en');
    let resolveSave!: () => void;
    const onQuickLog = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="ready"
        metrics={METRICS}
        entries={ENTRIES}
        goals={GOALS}
        leaderboards={LEADERBOARDS}
        onQuickLog={onQuickLog}
      />
    );

    await fireEvent.press(screen.getByTestId('tasks-progress-quick-log'));
    await fireEvent.changeText(
      screen.getByTestId('tasks-progress-amount-input'),
      '15'
    );
    await fireEvent.press(screen.getByTestId('tasks-progress-save'));
    await fireEvent.press(screen.getByTestId('tasks-progress-save'));
    expect(onQuickLog).toHaveBeenCalledTimes(1);

    expect(
      screen.getByTestId('tasks-progress-amount-input').props.editable
    ).toBe(false);
    expect(screen.getByTestId('tasks-progress-note-input').props.editable).toBe(
      false
    );
    expect(
      screen.getByTestId('tasks-progress-metric-select').props
        .accessibilityState?.disabled
    ).toBe(true);

    const closeButtons = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    expect(screen.getByTestId('tasks-progress-quick-log-sheet')).toBeTruthy();

    await act(async () => {
      resolveSave();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('tasks-progress-quick-log-sheet')).toBeNull();
  });

  it('closes quick log sheet, resets tab, and ignores late failures when scopeKey changes', async () => {
    let rejectSave!: (err: Error) => void;
    const onQuickLog = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );

    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="ready"
        metrics={METRICS}
        entries={ENTRIES}
        goals={GOALS}
        leaderboards={LEADERBOARDS}
        onQuickLog={onQuickLog}
      />
    );

    await fireEvent.press(screen.getByTestId('tasks-progress-quick-log'));
    await fireEvent.changeText(
      screen.getByTestId('tasks-progress-amount-input'),
      '10'
    );
    await fireEvent.press(screen.getByTestId('tasks-progress-save'));

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TasksProgressScreen
          scopeKey="u-2:ws-2"
          status="ready"
          metrics={METRICS}
          entries={ENTRIES}
          goals={GOALS}
          leaderboards={LEADERBOARDS}
          onQuickLog={onQuickLog}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('tasks-progress-quick-log-sheet')).toBeNull();

    await act(async () => {
      rejectSave(new Error('network'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('tasks-progress-quick-log'));
    expect(screen.getByTestId('tasks-progress-amount-input').props.value).toBe(
      ''
    );
    expect(
      screen.queryByText(getMessages('en').tasksProgressSaveFailed)
    ).toBeNull();
  });

  it('shows unavailable state when schemaAvailable=false even if status is empty or offline with cached entries', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="empty"
        schemaAvailable={false}
        metrics={[]}
        entries={[]}
        goals={[]}
        leaderboards={[]}
      />
    );

    expect(screen.getByText(en.tasksProgressUnavailable)).toBeTruthy();
    expect(screen.queryByText(en.tasksProgressEmpty)).toBeNull();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TasksProgressScreen
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          schemaAvailable={false}
          metrics={METRICS}
          entries={ENTRIES}
          goals={GOALS}
          leaderboards={LEADERBOARDS}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(en.tasksProgressUnavailable)).toBeTruthy();
    expect(screen.queryByTestId('progress-entry-e-1')).toBeNull();
  });

  it('locks quick log after failure, hides quick log when canManage=false, and renders no-permission cleanly', async () => {
    const onQuickLog = jest.fn(() => Promise.reject(new Error('network')));
    const screen = await renderWithTheme(
      <TasksProgressScreen
        scopeKey="u-1:ws-1"
        status="ready"
        metrics={METRICS}
        entries={ENTRIES}
        goals={GOALS}
        leaderboards={LEADERBOARDS}
        onQuickLog={onQuickLog}
      />
    );

    await fireEvent.press(screen.getByTestId('tasks-progress-quick-log'));
    await fireEvent.changeText(
      screen.getByTestId('tasks-progress-amount-input'),
      '10'
    );
    await fireEvent.press(screen.getByTestId('tasks-progress-save'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      screen.getByTestId('tasks-progress-save').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TasksProgressScreen
          scopeKey="u-1:ws-1"
          status="no-permission"
          canManage={false}
          metrics={METRICS}
          entries={ENTRIES}
          goals={GOALS}
          leaderboards={LEADERBOARDS}
          onQuickLog={onQuickLog}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('tasks-progress-quick-log')).toBeNull();
    expect(screen.queryByTestId('progress-entry-e-1')).toBeNull();
    expect(
      screen.getByText(getMessages('en').screenNoPermissionTitle)
    ).toBeTruthy();
  });
});
