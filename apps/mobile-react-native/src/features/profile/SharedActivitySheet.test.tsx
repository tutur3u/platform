import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { SharedActivitySheet } from './SharedActivitySheet';
import type { ProfileSharedActivityStats } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOW = new Date('2026-11-18T12:00:00Z');

const STATS_A: ProfileSharedActivityStats = {
  todayTime: 600,
  weekTime: 3600,
  monthTime: 7200,
  dailyActivity: [{ date: '2026-11-18', duration: 600 }],
};

const STATS_B: ProfileSharedActivityStats = {
  todayTime: 1800,
  weekTime: 5400,
  monthTime: 10800,
  dailyActivity: [{ date: '2026-11-18', duration: 1800 }],
};

describe('SharedActivitySheet', () => {
  it('renders only Flutter totals and read-only 84-day heatmap, nothing more', async () => {
    const { getByTestId, getByText } = await wrap(
      <SharedActivitySheet
        scopeKey="u-1:ws-1"
        memberId="m-1"
        memberName="Lan Vy"
        visible
        stats={STATS_A}
        now={NOW}
        timeZone="UTC"
        onClose={jest.fn()}
      />
    );

    expect(getByText('Lan Vy')).toBeTruthy();
    expect(getByText('Today')).toBeTruthy();
    expect(getByText('10 min tracked')).toBeTruthy();
    expect(getByText('This week')).toBeTruthy();
    expect(getByText('60 min tracked')).toBeTruthy();
    expect(getByText('This month')).toBeTruthy();
    expect(getByText('120 min tracked')).toBeTruthy();
    expect(getByTestId('profile-activity-chart')).toBeTruthy();

    const todayCell = getByTestId('activity-chart-cell-2026-11-18');
    expect(todayCell.props.accessibilityLabel).toContain('10 min tracked');
    expect(todayCell.props.accessibilityRole).toBeUndefined();
  });

  it('starts empty when person or scopeKey changes and ignores late answers for an earlier person', async () => {
    let resolvePersonA:
      | ((value: ProfileSharedActivityStats | null) => void)
      | undefined;
    let resolvePersonB:
      | ((value: ProfileSharedActivityStats | null) => void)
      | undefined;

    const onLoadStats = jest.fn((memberId: string) => {
      if (memberId === 'm-1') {
        return new Promise<ProfileSharedActivityStats | null>((resolve) => {
          resolvePersonA = resolve;
        });
      }
      return new Promise<ProfileSharedActivityStats | null>((resolve) => {
        resolvePersonB = resolve;
      });
    });

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <SharedActivitySheet
        scopeKey="u-1:ws-1"
        memberId="m-1"
        memberName="Lan Vy"
        visible
        onLoadStats={onLoadStats}
        now={NOW}
        timeZone="UTC"
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('shared-activity-loading')).toBeTruthy();

    // Switch person before m-1 resolves.
    await rerender(
      <ThemeProvider mode="light">
        <SharedActivitySheet
          scopeKey="u-1:ws-1"
          memberId="m-2"
          memberName="Quoc Bao"
          visible
          onLoadStats={onLoadStats}
          now={NOW}
          timeZone="UTC"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('Quoc Bao')).toBeTruthy();
    expect(getByTestId('shared-activity-loading')).toBeTruthy();

    // Late response for m-1 must be ignored!
    await act(async () => {
      resolvePersonA?.(STATS_A);
      await Promise.resolve();
    });

    expect(queryByText('10 min tracked')).toBeNull();
    expect(getByTestId('shared-activity-loading')).toBeTruthy();

    // m-2 resolves and renders cleanly.
    await act(async () => {
      resolvePersonB?.(STATS_B);
      await Promise.resolve();
    });

    expect(getByText('30 min tracked')).toBeTruthy();
    expect(getByText('90 min tracked')).toBeTruthy();
    expect(getByText('180 min tracked')).toBeTruthy();

    // Changing scopeKey starts empty again immediately.
    await rerender(
      <ThemeProvider mode="light">
        <SharedActivitySheet
          scopeKey="u-2:ws-2"
          memberId="m-2"
          memberName="Quoc Bao"
          visible
          onLoadStats={onLoadStats}
          now={NOW}
          timeZone="UTC"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByText('30 min tracked')).toBeNull();
    expect(getByTestId('shared-activity-loading')).toBeTruthy();
  });

  it('recovers from an initial load failure on Retry', async () => {
    let calls = 0;
    const onLoadStats = jest.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('offline');
      }
      return STATS_A;
    });

    const { getByTestId, getByText } = await wrap(
      <SharedActivitySheet
        scopeKey="u-1:ws-1"
        memberId="m-1"
        memberName="Lan Vy"
        visible
        onLoadStats={onLoadStats}
        now={NOW}
        timeZone="UTC"
        onClose={jest.fn()}
      />
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(getByText('This activity is no longer available.')).toBeTruthy();
    await fireEvent.press(getByTestId('shared-activity-retry'));

    await act(async () => {
      await Promise.resolve();
    });

    expect(getByText('10 min tracked')).toBeTruthy();
    expect(getByTestId('profile-activity-chart')).toBeTruthy();
  });

  it('hides member name, stats, and buttons on no-permission and supports offline state', async () => {
    const { getByText, queryByText, queryByTestId, rerender } = await wrap(
      <SharedActivitySheet
        scopeKey="u-1:ws-1"
        memberId="m-1"
        memberName="Lan Vy"
        visible
        status="no-permission"
        stats={STATS_A}
        onClose={jest.fn()}
      />
    );

    expect(getByText('Workspace activity')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Lan Vy')).toBeNull();
    expect(queryByText('10 min tracked')).toBeNull();
    expect(queryByTestId('profile-activity-chart')).toBeNull();
    expect(queryByTestId('shared-activity-retry')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <SharedActivitySheet
          scopeKey="u-1:ws-1"
          memberId="m-1"
          memberName="Lan Vy"
          visible
          status="empty"
          offline
          stats={null}
          onRefresh={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('You are offline')).toBeTruthy();
  });

  it('does not wipe stats or restart loading when parent passes a new inline onLoadStats function', async () => {
    const loaderCalls = jest.fn();
    const { getByText, queryByTestId, rerender } = await wrap(
      <SharedActivitySheet
        scopeKey="u-1:ws-1"
        memberId="m-1"
        memberName="Lan Vy"
        visible
        onLoadStats={async (id) => {
          loaderCalls(id);
          return STATS_A;
        }}
        now={NOW}
        timeZone="UTC"
        onClose={jest.fn()}
      />
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(getByText('10 min tracked')).toBeTruthy();
    expect(loaderCalls).toHaveBeenCalledTimes(1);

    // Re-render with a new inline onLoadStats reference on the same scopeKey/memberId
    await rerender(
      <ThemeProvider mode="light">
        <SharedActivitySheet
          scopeKey="u-1:ws-1"
          memberId="m-1"
          memberName="Lan Vy"
          visible
          onLoadStats={async (id) => {
            loaderCalls(id);
            return STATS_B;
          }}
          now={NOW}
          timeZone="UTC"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(loaderCalls).toHaveBeenCalledTimes(1);
    expect(queryByTestId('shared-activity-loading')).toBeNull();
    expect(getByText('10 min tracked')).toBeTruthy();
  });
});
