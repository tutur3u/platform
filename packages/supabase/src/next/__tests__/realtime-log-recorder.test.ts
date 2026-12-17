import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const aggregator = vi.hoisted(() => ({
  add: vi.fn(),
  flush: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../realtime-log-aggregator', () => ({
  getLogAggregator: () => aggregator,
}));

import {
  flushRealtimeLogs,
  REALTIME_LOG_MESSAGE_MAX_LENGTH,
  REALTIME_LOG_RATE_LIMIT,
  REALTIME_LOG_RATE_WINDOW_MS,
  recordRealtimeLog,
  resetRealtimeLogRateLimit,
} from '../realtime-log-recorder';

const WS = '2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f';
const USER = '607b78bc-0dca-4ba5-a34a-6bf4665913b2';
const OTHER = '7d3e1f20-1b2c-4d5e-8f90-a1b2c3d4e5f6';

describe('recordRealtimeLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRealtimeLogRateLimit();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds an entry with a timestamp and no structured data', () => {
    expect(
      recordRealtimeLog({ wsId: WS, userId: USER, kind: 'info', message: 'ok' })
    ).toBe(true);
    expect(aggregator.add).toHaveBeenCalledWith({
      wsId: WS,
      userId: USER,
      kind: 'info',
      message: 'ok',
      timestamp: expect.any(Date),
    });
  });

  it('truncates long messages', () => {
    recordRealtimeLog({
      wsId: WS,
      userId: USER,
      kind: 'info',
      message: 'x'.repeat(REALTIME_LOG_MESSAGE_MAX_LENGTH + 50),
    });
    expect(aggregator.add.mock.calls[0]?.[0].message).toHaveLength(
      REALTIME_LOG_MESSAGE_MAX_LENGTH
    );
  });

  it.each([
    ['', 'empty'],
    ['k'.repeat(33), 'too long'],
    ['info::x', 'delimiter'],
    ['<b>', 'markup'],
  ])('drops the kind %j (%s)', (kind) => {
    expect(
      recordRealtimeLog({ wsId: WS, userId: USER, kind, message: 'm' })
    ).toBe(false);
    expect(aggregator.add).not.toHaveBeenCalled();
  });

  it('drops identities that are not UUIDs', () => {
    expect(
      recordRealtimeLog({
        wsId: 'ws',
        userId: USER,
        kind: 'info',
        message: 'm',
      })
    ).toBe(false);
    expect(
      recordRealtimeLog({ wsId: WS, userId: 'u', kind: 'info', message: 'm' })
    ).toBe(false);
    expect(aggregator.add).not.toHaveBeenCalled();
  });

  it('limits each user per window and recovers after it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const entry = { wsId: WS, userId: USER, kind: 'info', message: 'm' };

    for (let i = 0; i < REALTIME_LOG_RATE_LIMIT; i++)
      expect(recordRealtimeLog(entry)).toBe(true);
    expect(recordRealtimeLog(entry)).toBe(false);
    expect(recordRealtimeLog({ ...entry, userId: OTHER })).toBe(true);

    vi.advanceTimersByTime(REALTIME_LOG_RATE_WINDOW_MS + 1);
    expect(recordRealtimeLog(entry)).toBe(true);
    expect(aggregator.add).toHaveBeenCalledTimes(REALTIME_LOG_RATE_LIMIT + 2);
  });

  it('reports a failed add without throwing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    aggregator.add.mockImplementationOnce(() => {
      throw new Error('full');
    });
    expect(
      recordRealtimeLog({ wsId: WS, userId: USER, kind: 'info', message: 'm' })
    ).toBe(false);
  });

  it('flushes the aggregator', async () => {
    await flushRealtimeLogs();
    expect(aggregator.flush).toHaveBeenCalledTimes(1);
  });
});
