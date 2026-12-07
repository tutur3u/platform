// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOCK_TICK_MS, useClock } from './use-clock';

describe('useClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T08:59:50.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the time rounded to the tick and follows it', () => {
    const { result, unmount } = renderHook(() => useClock());
    expect(result.current).toBe(Date.parse('2026-12-07T08:59:30.000Z'));

    act(() => {
      vi.advanceTimersByTime(CLOCK_TICK_MS);
    });
    expect(result.current).toBe(Date.parse('2026-12-07T09:00:00.000Z'));

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
