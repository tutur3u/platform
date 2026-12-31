import { useEffect, useRef, useState } from 'react';

interface GuardedAttempt {
  id: string;
  submitted_at: string | null;
}

function isTestGuardEntry() {
  return Boolean(window.history.state?.__testGuard);
}

/**
 * Adds a history entry, such as the one that catches Back. The router replaces
 * `history.pushState` on the instance and loads the page again on every call,
 * so this uses the browser's own method.
 */
function addHistoryEntry(state: unknown, href: string) {
  History.prototype.pushState.call(window.history, state, '', href);
}

/**
 * Keeps the learner on a running test when they press Back, until they choose
 * to leave or submit it. The page shows the question while `asking` is true.
 * `openCourse` is for a test that has no page before it.
 */
export function useTestLeaveGuard(
  attempt: GuardedAttempt | null | undefined,
  openCourse: () => void
) {
  const [asking, setAsking] = useState(false);
  const removeListenersRef = useRef<() => void>(undefined);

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
    const testState = { ...window.history.state, __testGuard: false };
    const guardState = { ...testState, __testGuard: true };
    if (!isTestGuardEntry()) addHistoryEntry(guardState, testHref);

    const handlePopState = (event: PopStateEvent) => {
      // Back only closed something above the test, such as a settings window.
      if (isTestGuardEntry()) return;
      // Stay on the page while asking. The router must not see this step: it
      // would load the page again.
      event.stopImmediatePropagation();
      // A browser may skip the extra entry and go to the page before. Put the
      // test back first, so that leaving is always two steps.
      if (window.location.href !== testHref)
        addHistoryEntry(testState, testHref);
      addHistoryEntry(guardState, testHref);
      setAsking(true);
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    // Capture runs before the router's own listener.
    window.addEventListener('popstate', handlePopState, true);

    const removeListeners = () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState, true);
    };
    removeListenersRef.current = removeListeners;
    return () => {
      removeListeners();
      // A test that is submitted while the question is open needs no answer.
      setAsking(false);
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

  return {
    asking,
    stay: () => setAsking(false),
    leave: () => {
      setAsking(false);
      removeListenersRef.current?.();
      // The extra entry is always the last one, so two entries are the test
      // and the extra one: a test opened in its own tab.
      if (window.history.length <= 2) openCourse();
      // Over the extra entry and the test, to the page before.
      else window.history.go(-2);
    },
  };
}
