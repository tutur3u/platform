import { afterEach, describe, expect, it, vi } from 'vitest';
import { localToday } from './local-today';

describe('localToday', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ['Asia/Ho_Chi_Minh', '2026-12-22T23:30:00Z', '2026-12-23'],
    ['Asia/Ho_Chi_Minh', '2026-12-23T16:59:00Z', '2026-12-23'],
    ['Asia/Ho_Chi_Minh', '2026-12-23T17:00:00Z', '2026-12-24'],
    ['America/Los_Angeles', '2026-12-23T02:00:00Z', '2026-12-22'],
    ['UTC', '2026-12-22T23:30:00Z', '2026-12-22'],
  ])('returns the day in %s at %s', (zone, now, expected) => {
    vi.stubEnv('TZ', zone);
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });

    expect(localToday()).toBe(expected);
  });
});
