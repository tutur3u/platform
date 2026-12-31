import { useEffect, useRef } from 'react';

interface GuardedAttempt {
  id: string;
  submitted_at: string | null;
}

function isTestGuardEntry() {
  return Boolean(window.history.state?.__testGuard);
}

/**
 * Adds the history entry that catches the Back button. The router replaces
 * `history.pushState` on the instance and loads the page again on every call,
 * so this uses the browser's own method.
 */
function addTestGuardEntry(state: unknown, href: string) {
  History.prototype.pushState.call(window.history, state, '', href);
}

/** Asks before the learner leaves a running test, until it is submitted. */
export function useTestLeaveGuard(
  attempt: GuardedAttempt | null | undefined,
  confirmText: string
) {
  // The texts change with every page load, so the guard reads them here.
  const confirmTextRef = useRef(confirmText);
  useEffect(() => {
    confirmTextRef.current = confirmText;
  }, [confirmText]);

  const runningId = attempt && !attempt.submitted_at ? attempt.id : undefined;
  useEffect(() => {
    if (!runningId) return;

    // beforeunload: catches refresh, tab close, URL bar navigation
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };

    // popstate: catches browser back button and swipe-back gestures.
    // One extra entry makes pressing back fire popstate instead of leaving.
    const testHref = window.location.href;
    // Keep what the router stores in the entry, or it treats it as unknown.
    const guardState = { ...window.history.state, __testGuard: true };
    if (!isTestGuardEntry()) addTestGuardEntry(guardState, testHref);

    const handlePopState = (event: PopStateEvent) => {
      const leave = window.confirm(confirmTextRef.current);
      if (!leave) {
        // Stay on the page. The router must not see this step: it would load
        // the page again, and a refused load would replace the open test.
        event.stopImmediatePropagation();
        addTestGuardEntry(guardState, testHref);
        return;
      }
      window.removeEventListener('popstate', handlePopState, true);
      // Back only left the extra entry: take the step the learner asked for.
      if (window.location.href === testHref) {
        event.stopImmediatePropagation();
        window.history.back();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    // Capture runs before the router's own listener.
    window.addEventListener('popstate', handlePopState, true);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState, true);
    };
  }, [runningId]);

  // A submitted test needs no guard: step off the extra entry, so that Back
  // leaves the page with one press.
  const submittedId = attempt?.submitted_at ? attempt.id : undefined;
  const removedForRef = useRef<string>(undefined);
  useEffect(() => {
    if (
      !submittedId ||
      removedForRef.current === submittedId ||
      !isTestGuardEntry()
    )
      return;
    removedForRef.current = submittedId;
    window.addEventListener(
      'popstate',
      (event) => event.stopImmediatePropagation(),
      { capture: true, once: true }
    );
    window.history.back();
  }, [submittedId]);
}
