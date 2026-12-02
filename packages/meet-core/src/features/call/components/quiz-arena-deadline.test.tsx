// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDeadlinePassed } from './quiz-arena-play';

const opened = Date.UTC(2026, 11, 3, 2, 0, 0);
const deadline = opened + 30_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('keeps a tile open on a device whose clock runs a minute fast', () => {
  // The device reads 60 s past the room the moment the tile opens.
  vi.setSystemTime(opened + 60_000);
  const { result } = renderHook(() => useDeadlinePassed(deadline, -60_000));
  act(() => {
    vi.advanceTimersByTime(29_000);
  });
  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(result.current).toBe(true);
});

it('ends the countdown on time on a device whose clock runs slow', () => {
  vi.setSystemTime(opened - 45_000);
  const { result } = renderHook(() => useDeadlinePassed(deadline, 45_000));
  act(() => {
    vi.advanceTimersByTime(30_000);
  });
  expect(result.current).toBe(true);
});

it('keeps a tile open until the room clock is known', () => {
  // A device 60 s fast reads the tile before the room's clock is known.
  vi.setSystemTime(opened + 60_000);
  const { result, rerender } = renderHook(
    ({ skew }: { skew: number | undefined }) =>
      useDeadlinePassed(deadline, skew),
    { initialProps: { skew: undefined } }
  );
  act(() => {
    vi.advanceTimersByTime(0);
  });
  expect(result.current).toBe(false);
  rerender({ skew: -60_000 });
  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(30_000);
  });
  expect(result.current).toBe(true);
});

it('stays expired when the room clock moves by a few milliseconds after the end', () => {
  vi.setSystemTime(deadline + 10_000);
  const { result, rerender } = renderHook(
    ({ skew }) => useDeadlinePassed(deadline, skew),
    { initialProps: { skew: 0 } }
  );
  // Already expired on the first render, before any timer runs.
  expect(result.current).toBe(true);
  rerender({ skew: 7 });
  expect(result.current).toBe(true);
});
