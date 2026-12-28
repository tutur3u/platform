/**
 * A revocation-only signal that the signed-in session is about to end or
 * change (sign-out, account switch). Client modules that keep per-user data
 * in browser storage listen for it and clear that data before navigation.
 */
export const SESSION_ENDING_EVENT = 'tuturuuu:session-ending';

/** Announces that the current session is ending. Safe to call on the server. */
export function announceSessionEnding() {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(SESSION_ENDING_EVENT));
  } catch {
    // A listener failure must never block sign-out.
  }
  announceSessionEndingToOtherWindows();
}

/** Keep local recovery controls mounted while retiring other views. */
export function announceSessionEndingToOtherWindows() {
  if (typeof window === 'undefined') return;
  // Send both ways so windows with different browser capabilities still agree.
  // Neither transport carries identity, credentials or a recovery action.
  try {
    const channel = new window.BroadcastChannel(SESSION_ENDING_EVENT);
    try {
      channel.postMessage(SESSION_ENDING_EVENT);
    } finally {
      channel.close();
    }
  } catch {
    // Storage events also work without BroadcastChannel.
  }
  try {
    window.localStorage.setItem(SESSION_ENDING_EVENT, '1');
    window.localStorage.removeItem(SESSION_ENDING_EVENT);
  } catch {
    // Storage access can be disabled independently of messaging.
  }
}

/** Subscribes to the session-ending signal; returns an unsubscribe function. */
export function onSessionEnding(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(SESSION_ENDING_EVENT, listener);
  return () => window.removeEventListener(SESSION_ENDING_EVENT, listener);
}

// One retirement per view. Remote events never grant access or propagate.
export function onSessionRetired(listener: () => void) {
  if (typeof window === 'undefined') return () => {};
  let active = true;
  function retire() {
    if (!active) return;
    active = false;
    listener();
  }
  const off = onSessionEnding(retire);
  function storage(event: StorageEvent) {
    if (event.key === SESSION_ENDING_EVENT && event.newValue === '1') retire();
  }
  window.addEventListener('storage', storage);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new window.BroadcastChannel(SESSION_ENDING_EVENT);
    channel.onmessage = (event) => {
      if (event.data === SESSION_ENDING_EVENT) retire();
    };
  } catch {
    // The storage listener stays active.
  }
  return () => {
    active = false;
    off();
    window.removeEventListener('storage', storage);
    channel?.close();
  };
}

/** Localized recovery action for a shell that outlives the private page. */
export type LogoutRecovery = {
  message: string;
  retryLabel: string;
  confirmation: string;
  confirmLabel: string;
  cancelLabel: string;
  pendingLabel: string;
  retry: () => Promise<void>;
};

const RECOVERY_EVENT = 'tuturuuu:logout-recovery';

export function announceLogoutRecovery(action: LogoutRecovery) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent(RECOVERY_EVENT, { detail: action }));
}

export function onLogoutRecovery(listener: (action: LogoutRecovery) => void) {
  const receive = (event: Event) =>
    listener((event as CustomEvent<LogoutRecovery>).detail);
  window.addEventListener(RECOVERY_EVENT, receive);
  return () => window.removeEventListener(RECOVERY_EVENT, receive);
}
