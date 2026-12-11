'use client';

import { type RefObject, useCallback } from 'react';
import { NAME_UPDATE_DEBOUNCE_MS } from '../constants';

/**
 * The editor's debounced rename and its flush before a close.
 *
 * With the navigation shell, a failed rename keeps the pending name, so the
 * flush resolves false and the close stays refused. Without it, the pending
 * name clears once the save is sent and the flush always resolves true.
 */
export function useTaskNameUpdates({
  shell,
  saveNameToDatabase,
  nameUpdateTimerRef,
  pendingNameRef,
}: {
  shell: boolean;
  saveNameToDatabase: (name: string) => Promise<boolean>;
  nameUpdateTimerRef: RefObject<ReturnType<typeof setTimeout> | null>;
  pendingNameRef: RefObject<string | null>;
}) {
  const updateName = useCallback(
    (newName: string) => {
      if (nameUpdateTimerRef.current) clearTimeout(nameUpdateTimerRef.current);
      pendingNameRef.current = newName;
      nameUpdateTimerRef.current = setTimeout(() => {
        nameUpdateTimerRef.current = null;
        if (!shell) {
          void saveNameToDatabase(newName);
          pendingNameRef.current = null;
          return;
        }
        void saveNameToDatabase(newName).then((saved) => {
          if (saved && pendingNameRef.current === newName)
            pendingNameRef.current = null;
        });
      }, NAME_UPDATE_DEBOUNCE_MS);
    },
    [nameUpdateTimerRef, pendingNameRef, saveNameToDatabase, shell]
  );

  const flushNameUpdate = useCallback(async () => {
    if (nameUpdateTimerRef.current) clearTimeout(nameUpdateTimerRef.current);
    nameUpdateTimerRef.current = null;
    const pendingName = pendingNameRef.current;
    if (!pendingName) return true;
    if (!shell) {
      await saveNameToDatabase(pendingName);
      pendingNameRef.current = null;
      return true;
    }
    const saved = await saveNameToDatabase(pendingName);
    if (saved && pendingNameRef.current === pendingName)
      pendingNameRef.current = null;
    return saved;
  }, [nameUpdateTimerRef, pendingNameRef, saveNameToDatabase, shell]);

  return { updateName, flushNameUpdate };
}
