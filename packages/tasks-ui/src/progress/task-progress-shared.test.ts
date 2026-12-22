import { afterEach, describe, expect, it, vi } from 'vitest';
import { today } from './task-progress-shared';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('today', () => {
  it.each([
    ['Asia/Ho_Chi_Minh', '2026-12-22T23:00:00.000Z', '2026-12-23'],
    ['Asia/Ho_Chi_Minh', '2026-12-23T01:00:00.000Z', '2026-12-23'],
    ['America/Los_Angeles', '2026-12-23T02:00:00.000Z', '2026-12-22'],
  ])('is the calendar day in %s at %s', (zone, now, expected) => {
    vi.stubEnv('TZ', zone);
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });

    expect(today()).toBe(expected);
  });
});
