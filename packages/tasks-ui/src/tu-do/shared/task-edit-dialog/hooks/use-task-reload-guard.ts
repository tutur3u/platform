'use client';

import { useCallback, useRef, useState } from 'react';

function reloadWindow() {
  window.location.reload();
}

/**
 * Reload for the task dialog's live-sync notices that never drops a
 * description edit: pending changes are saved and verified first (the same
 * path a normal close uses), and when that save cannot be confirmed the page
 * reloads only after the user explicitly discards them.
 */
export function useTaskReloadGuard({
  persistDescription,
  reload = reloadWindow,
}: {
  /** Saves and verifies pending description changes; true when none remain. */
  persistDescription: () => Promise<boolean>;
  reload?: () => void;
}) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const pendingRef = useRef(false);

  const requestReload = useCallback(async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const saved = await persistDescription().catch(() => false);
      if (saved) reload();
      else setConfirmDiscardOpen(true);
    } finally {
      pendingRef.current = false;
    }
  }, [persistDescription, reload]);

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
