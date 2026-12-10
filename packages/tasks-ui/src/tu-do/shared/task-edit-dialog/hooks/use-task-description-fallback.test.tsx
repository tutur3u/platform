import { act, renderHook } from '@testing-library/react';
import { useCallback, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRealtimeSyncStatus } from '../components/realtime-sync-status';
import {
  useTaskDescriptionFallback,
  useTaskDescriptionFallbackRecovery,
} from './use-task-description-fallback';

/**
 * Mirrors the task dialog's wiring: the provider keeps running in fallback,
 * the editor sees masked values, and the header pill reads the live ones.
 */
function useDialogSync({
  liveConnected,
  liveHydrated,
}: {
  liveConnected: boolean;
  liveHydrated: boolean;
}) {
  const taskId = 'task-1';
  const [fallbackTaskId, setFallbackTaskId] = useState<string>();
  const editedRef = useRef(false);
  const descriptionRealtimeEnabled = fallbackTaskId !== taskId;
  const clearFallback = useCallback(() => setFallbackTaskId(undefined), []);
  useTaskDescriptionFallback({
    taskId: descriptionRealtimeEnabled ? taskId : undefined,
    ready: descriptionRealtimeEnabled && liveHydrated && liveConnected,
    hydrationFailed: false,
    setFallbackTaskId,
  });
  useTaskDescriptionFallbackRecovery({
    taskId,
    fallbackTaskId,
    ready: liveHydrated && liveConnected,
    editedRef,
    clearFallback,
  });
  const pill = getRealtimeSyncStatus({
    connected: liveConnected,
    synced: liveConnected && liveHydrated,
    connectionState: liveConnected ? 'connected' : 'reconnecting',
    descriptionFallback: fallbackTaskId === taskId,
  });
  return { descriptionRealtimeEnabled, editedRef, pill };
}

describe('task description fallback recovery', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('falls back after 2.5 s, then returns to live sync and a green pill once the server recovers', () => {
    const { result, rerender } = renderHook((props) => useDialogSync(props), {
      initialProps: { liveConnected: false, liveHydrated: false },
    });
    expect(result.current.pill.label).toBe('reconnecting');
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(result.current.descriptionRealtimeEnabled).toBe(false);
    expect(result.current.pill.label).toBe('reconnecting');

    // Description read and join succeed later (e.g. after a 504 burst).
    rerender({ liveConnected: true, liveHydrated: true });
    expect(result.current.descriptionRealtimeEnabled).toBe(true);
    expect(result.current.pill.label).toBe('synced');
    expect(result.current.pill.tone).toBe('ok');

    // Ready now: a later blip does not drop back to fallback.
    rerender({ liveConnected: false, liveHydrated: true });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.descriptionRealtimeEnabled).toBe(true);
  });

  it('keeps edits made in fallback and says they are saved directly', () => {
    const { result, rerender } = renderHook((props) => useDialogSync(props), {
      initialProps: { liveConnected: false, liveHydrated: false },
    });
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    result.current.editedRef.current = true;
    rerender({ liveConnected: true, liveHydrated: true });
    expect(result.current.descriptionRealtimeEnabled).toBe(false);
    expect(result.current.pill.label).toBe('sync_direct');
  });

  it('does not touch a dialog that never fell back', () => {
    const clearFallback = vi.fn();
    renderHook(() =>
      useTaskDescriptionFallbackRecovery({
        taskId: 'task-1',
        fallbackTaskId: undefined,
        ready: true,
        editedRef: { current: false },
        clearFallback,
      })
    );
    expect(clearFallback).not.toHaveBeenCalled();
  });
});
