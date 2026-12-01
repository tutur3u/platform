'use client';

import { useEffect, useSyncExternalStore } from 'react';

/** One request per blocker per device within this window. */
export const MIRA_FIX_REQUEST_WINDOW_MS = 5 * 60_000;

/** A setting that blocks Mira and that someone in the room may fix. */
export type MiraFixBlocker = 'workspace_terms';

let pending: { blocker: MiraFixBlocker; id: number } | null = null;
let nextId = 1;
const sentAt = new Map<MiraFixBlocker, number>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const notify = () => {
  for (const listener of listeners) listener();
};

/** Whether this device asked about `blocker` within the request window. */
export function miraFixRequested(blocker: MiraFixBlocker, now = Date.now()) {
  return now - (sentAt.get(blocker) ?? -Infinity) < MIRA_FIX_REQUEST_WINDOW_MS;
}

/**
 * Asks the people in the room who can fix `blocker` to fix it. The call's
 * relay posts one chat line for everyone; a repeat inside the window is
 * dropped. Returns false when nothing was sent.
 */
export function requestMiraFix(blocker: MiraFixBlocker) {
  if (miraFixRequested(blocker)) return false;
  sentAt.set(blocker, Date.now());
  pending = { blocker, id: nextId++ };
  notify();
  return true;
}

/** Re-renders a surface when a request is sent, so its button can settle. */
export function useMiraFixRequested(blocker: MiraFixBlocker) {
  useSyncExternalStore(
    subscribe,
    () => sentAt.get(blocker) ?? 0,
    () => 0
  );
  return miraFixRequested(blocker);
}

/** The call's relay: sends each pending request once. */
export function useMiraFixRequestRelay(
  send: (blocker: MiraFixBlocker) => void
) {
  const request = useSyncExternalStore(
    subscribe,
    () => pending,
    () => null
  );
  useEffect(() => {
    if (!request) return;
    pending = null;
    send(request.blocker);
  }, [request, send]);
}
