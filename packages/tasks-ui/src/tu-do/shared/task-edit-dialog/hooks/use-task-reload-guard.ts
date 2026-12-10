'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

function reloadWindow() {
  window.location.reload();
}

/**
 * Saves before a Reload at most this many times when edits keep arriving
 * during each save; after that the user decides.
 */
export const RELOAD_SAVE_ROUNDS = 3;

/**
 * Reload for the task dialog's live-sync notices that never drops a
 * description edit: pending changes are saved and verified first (the same
 * path a normal close uses), and the page reloads only once nothing unsaved
 * remains, rechecked after every save since the user can keep typing while
 * it is out. When a save cannot be confirmed, or edits keep arriving, the
 * page reloads only after the user explicitly discards them.
 *
 * A Reload belongs to one opening of one task: closing the dialog, opening
 * another task, or unmounting drops a pending one, so a late save never
 * navigates away from whatever is open by then.
 */
export function useTaskReloadGuard({
  persistDescription,
  hasUnsavedDescription,
  onSaveRefused,
  taskId,
  active,
  reload = reloadWindow,
}: {
  /** Saves and verifies pending description changes; true when none remain. */
  persistDescription: () => Promise<boolean>;
  /** True while any description edit is unsaved, oversized ones included. */
  hasUnsavedDescription: () => boolean;
  /**
   * A save was refused (an oversized description cannot be saved): the
   * Reload confirmation replaces the dialog's close-time overflow warning.
   */
  onSaveRefused?: () => void;
  taskId?: string;
  /** The dialog is open. */
  active: boolean;
  reload?: () => void;
}) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  /** Advances whenever the opening ends, invalidating pending Reloads. */
  const sessionRef = useRef(0);
  /** The session whose Reload is saving, if any. */
  const pendingRef = useRef<number | null>(null);

  useEffect(() => {
    const session = ++sessionRef.current;
    return () => {
      if (sessionRef.current === session) sessionRef.current++;
      setConfirmDiscardOpen(false);
    };
  }, [taskId, active]);

  const requestReload = useCallback(async () => {
    const session = sessionRef.current;
    if (pendingRef.current === session) return;
    pendingRef.current = session;
    const current = () => sessionRef.current === session;
    try {
      for (let round = 0; round < RELOAD_SAVE_ROUNDS; round++) {
        const saved = await persistDescription().catch(() => false);
        if (!current()) return;
        if (!saved) {
          onSaveRefused?.();
          break;
        }
        // Edits made while the save was out are not in it.
        if (!hasUnsavedDescription()) return reload();
      }
      setConfirmDiscardOpen(true);
    } finally {
      if (pendingRef.current === session) pendingRef.current = null;
    }
  }, [persistDescription, hasUnsavedDescription, onSaveRefused, reload]);

  const discardAndReload = useCallback(() => {
    setConfirmDiscardOpen(false);
    reload();
  }, [reload]);

  return {
    requestReload,
    confirmDiscardOpen,
    setConfirmDiscardOpen,
    discardAndReload,
  };
}
