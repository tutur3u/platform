import { useEffect } from 'react';
import { toast } from 'sonner';

const NOTICE_MS = 10_000;
const STORAGE_KEY = 'tuturuuu_session_end_notice';
/** A page that never opened must not surprise a later visit. */
const CARRY_MS = 5 * 60_000;
/** A page that only redirects is gone before this, and passes the notice on. */
const SEEN_MS = 2000;

/** Says on this page that a session may still be open. */
export function showSessionEndNotice(message: string) {
  toast.warning(message, { duration: NOTICE_MS, id: STORAGE_KEY });
}

/**
 * Leaves the notice for the next page of this tab. The caller opens that page
 * at once, so the page of the account that left never waits for a notice. It
 * keeps the fixed text only, and nothing about the account.
 */
export function carrySessionEndNotice(message: string) {
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ at: Date.now(), message })
    );
  } catch {
    // Without storage the notice shows until the next page opens.
    showSessionEndNotice(message);
  }
}

function readCarriedNotice() {
  try {
    const { at, message } = JSON.parse(
      window.sessionStorage.getItem(STORAGE_KEY) ?? '{}'
    ) as { at?: unknown; message?: unknown };
    return typeof message === 'string' &&
      typeof at === 'number' &&
      Date.now() - at < CARRY_MS
      ? message
      : null;
  } catch {
    return null;
  }
}

/** Shows the notice that the previous page left. The shared toaster runs it. */
export function useCarriedSessionEndNotice() {
  useEffect(() => {
    const message = readCarriedNotice();
    if (!message) return;
    showSessionEndNotice(message);
    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // It expires on its own.
      }
    }, SEEN_MS);
    return () => window.clearTimeout(timer);
  }, []);
}
