'use client';

import { type RefObject, useCallback, useRef } from 'react';
import { NAME_UPDATE_DEBOUNCE_MS } from '../constants';

/**
 * The editor's debounced rename and its flush before a close.
 *
 * With the navigation shell, every title edit takes the next revision. A
 * save's result clears the pending name only when no newer edit replaced it,
 * a failed rename keeps it, and the flush awaits the newest requested write
 * even when no edit is pending or its write is already in flight, so the
 * close sees the last title the user typed without sending it twice. Without the shell, the pending name clears once the save is sent and
 * the flush always resolves true.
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
  const revisionRef = useRef(0);
  const pendingRevisionRef = useRef(0);
  const latestWriteRef = useRef<Promise<boolean> | null>(null);
  const latestWriteRevisionRef = useRef(0);

  const writeRevision = useCallback(
    (name: string, revision: number) => {
      const write = saveNameToDatabase(name).then((saved) => {
        if (saved && pendingRevisionRef.current === revision)
          pendingNameRef.current = null;
        // A failed write leaves its revision to be sent again by the next flush.
        if (!saved && latestWriteRevisionRef.current === revision)
          latestWriteRevisionRef.current = 0;
        return saved;
      });
      latestWriteRef.current = write;
      latestWriteRevisionRef.current = revision;
      return write;
    },
    [pendingNameRef, saveNameToDatabase]
  );

  const updateName = useCallback(
    (newName: string) => {
      if (nameUpdateTimerRef.current) clearTimeout(nameUpdateTimerRef.current);
      pendingNameRef.current = newName;
      revisionRef.current += 1;
      const revision = revisionRef.current;
      pendingRevisionRef.current = revision;
      nameUpdateTimerRef.current = setTimeout(() => {
        nameUpdateTimerRef.current = null;
        if (!shell) {
          void saveNameToDatabase(newName);
          pendingNameRef.current = null;
          return;
        }
        void writeRevision(newName, revision);
      }, NAME_UPDATE_DEBOUNCE_MS);
    },
    [
      nameUpdateTimerRef,
      pendingNameRef,
      saveNameToDatabase,
      shell,
      writeRevision,
    ]
  );

  const flushNameUpdate = useCallback(async () => {
    if (nameUpdateTimerRef.current) clearTimeout(nameUpdateTimerRef.current);
    nameUpdateTimerRef.current = null;
    const pendingName = pendingNameRef.current;
    if (!shell) {
      if (!pendingName) return true;
      await saveNameToDatabase(pendingName);
      pendingNameRef.current = null;
      return true;
    }
    // Renames run in order, so the newest write settles after every earlier one.
    // A revision already being written is awaited rather than sent again.
    const revision = pendingRevisionRef.current;
    if (pendingName && latestWriteRevisionRef.current !== revision)
      return writeRevision(pendingName, revision);
    return latestWriteRef.current ? latestWriteRef.current : true;
  }, [
    nameUpdateTimerRef,
    pendingNameRef,
    saveNameToDatabase,
    shell,
    writeRevision,
  ]);

  return { updateName, flushNameUpdate };
}
