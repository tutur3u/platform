import { useEffect, useRef } from 'react';

const INITIAL_COLLABORATION_TIMEOUT_MS = 2500;

export function useTaskDescriptionFallback({
  taskId,
  ready,
  hydrationFailed,
  setFallbackTaskId,
}: {
  taskId?: string;
  ready: boolean;
  hydrationFailed: boolean;
  setFallbackTaskId: (taskId: string) => void;
}) {
  const readyTaskId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!taskId) {
      readyTaskId.current = undefined;
      return;
    }
    if (ready) {
      readyTaskId.current = taskId;
      return;
    }
    if (readyTaskId.current === taskId) return;

    if (hydrationFailed) {
      setFallbackTaskId(taskId);
      return;
    }

    const timeout = setTimeout(
      () => setFallbackTaskId(taskId),
      INITIAL_COLLABORATION_TIMEOUT_MS
    );
    return () => clearTimeout(timeout);
  }, [taskId, ready, hydrationFailed, setFallbackTaskId]);
}

/**
 * Leaves the board-data fallback once live sync is ready again (the
 * description read and the channel both succeeded), unless the description
 * was edited while in fallback: those edits are saved directly and must not
 * be swapped for the live document under the user.
 *
 * Without this, one slow or failed description read or join during the first
 * 2.5 s left the dialog in fallback with live sync torn down, and the header
 * pill read "Reconnecting..." with nothing retrying.
 */
export function useTaskDescriptionFallbackRecovery({
  taskId,
  fallbackTaskId,
  ready,
  editedRef,
  clearFallback,
}: {
  taskId?: string;
  fallbackTaskId?: string;
  ready: boolean;
  editedRef: { current: boolean };
  clearFallback: () => void;
}) {
  useEffect(() => {
    if (!taskId || fallbackTaskId !== taskId || !ready) return;
    if (editedRef.current) return;
    clearFallback();
  }, [taskId, fallbackTaskId, ready, editedRef, clearFallback]);
}
