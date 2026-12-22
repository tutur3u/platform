import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAnalyticsFilters } from './use-analytics-filters';

describe('useAnalyticsFilters', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 23, 0, 30));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['this-year', '2026-01-01', '2026-12-31'],
    ['this-quarter', '2026-10-01', '2026-12-31'],
    ['last-month', '2026-11-01', '2026-11-30'],
    ['7d', '2026-12-17', '2026-12-23'],
  ] as const)(
    'requests the local dates of %s',
    (preset, startDate, endDate) => {
      const { result } = renderHook(() => useAnalyticsFilters());
      act(() => result.current.setPreset(preset));
      expect(result.current.apiDateRange).toEqual({ endDate, startDate });
    }
  );

  it('leaves an open range open', () => {
    const { result } = renderHook(() => useAnalyticsFilters());
    act(() => result.current.setPreset('all'));
    expect(result.current.apiDateRange).toEqual({
      endDate: null,
      startDate: null,
    });
  });
});
