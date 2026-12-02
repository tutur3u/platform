'use client';

import { useEffect } from 'react';
import type { PrejoinJoinIntent } from './prejoin-context';

/**
 * Completes a Join pressed before the room could take it: joins once the room
 * is ready, and drops the request when the connection fails so a retry does
 * not join without a fresh press.
 */
export function useEarlyJoin({
  intent,
  ready,
  failed,
  join,
}: {
  intent: PrejoinJoinIntent | null;
  ready: boolean;
  failed: boolean;
  join: () => void;
}) {
  const requested = intent?.requested ?? false;
  const cancel = intent?.cancel;
  useEffect(() => {
    if (requested && failed) cancel?.();
  }, [requested, failed, cancel]);
  useEffect(() => {
    if (requested && ready && !failed) join();
  }, [requested, ready, failed, join]);
}
