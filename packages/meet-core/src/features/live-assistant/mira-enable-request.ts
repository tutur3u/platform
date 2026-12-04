'use client';

import { useSyncExternalStore } from 'react';

/** Why a surface asks to turn Mira on. */
export type MiraEnableRequest = {
  /**
   * The meeting the request is for; another meeting's dialog ignores it.
   * Surfaces that do not know the meeting reach the call's one dialog.
   */
  meetingId?: string;
  /** `workspace`: the workspace gate refused. `room`: Mira is off here. */
  reason: 'workspace' | 'room';
  /** Runs once every missing step is done, such as starting the transcript. */
  onEnabled?: () => Promise<unknown>;
  /**
   * `onEnabled` needs the requester's own Mira on (Start transcript), so the
   * same confirm turns it on for them, and only for them.
   */
  forSelf?: boolean;
  /**
   * Runs instead of `onEnabled` when room Mira is on but the requester's own
   * Mira must be chosen in the Mira control (the tick-box flow).
   */
  onSelfNeeded?: () => void;
};

let request: MiraEnableRequest | null = null;
let hosts = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Opens the call's Mira enable dialog, or null where no dialog is mounted
 * (outside a call), so a surface can fall back to its own control.
 */
export function useMiraEnableOpener() {
  const mounted = useSyncExternalStore(
    subscribe,
    () => hosts > 0,
    () => false
  );
  if (!mounted) return null;
  return (next: MiraEnableRequest) => {
    request = next;
    notify();
  };
}

/** The open request, for the one dialog a call mounts. */
export function useMiraEnableRequest() {
  return useSyncExternalStore(
    subscribe,
    () => request,
    () => null
  );
}

export function clearMiraEnableRequest() {
  request = null;
  notify();
}

/** Registers the call's dialog; returns its cleanup. */
export function registerMiraEnableHost() {
  hosts++;
  notify();
  return () => {
    hosts--;
    if (hosts === 0) request = null;
    notify();
  };
}
