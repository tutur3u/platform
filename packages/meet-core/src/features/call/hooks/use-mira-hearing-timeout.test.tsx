// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CallState } from '../lib/call-state';
import { INITIAL_PRESENCE_STATE } from '../lib/presence-transport';
import { useMiraHearingTimeout } from './use-mira-hearing-timeout';

afterEach(() => vi.useRealTimers());

it('expires a private hearing cue when no end frame arrives', () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => {
    const [state, setState] = useState<CallState>({
      ...INITIAL_PRESENCE_STATE,
      miraVoice: {
        id: 'voice',
        muted: false,
        speaking: false,
        mode: 'addressed',
        expiresAt: Date.now() + 20_000,
        phase: 'hearing-you',
        hearingSelf: true,
        inputLevel: 42,
      },
    });
    useMiraHearingTimeout(state.miraVoice, setState);
    return state.miraVoice;
  });
  act(() => vi.advanceTimersByTime(1_499));
  expect(result.current?.hearingSelf).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toMatchObject({ phase: 'listening', inputLevel: 0 });
  expect(result.current?.hearingSelf).toBeUndefined();
});

it('cancels the scheduled hearing update on unmount', () => {
  vi.useFakeTimers();
  const update = vi.fn();
  const { unmount } = renderHook(() =>
    useMiraHearingTimeout(
      {
        id: 'voice',
        muted: false,
        speaking: false,
        mode: 'addressed',
        expiresAt: Date.now() + 20_000,
        phase: 'hearing-you',
        hearingSelf: true,
        inputLevel: 42,
      },
      update
    )
  );
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(1_500));
  expect(update).not.toHaveBeenCalled();
});
