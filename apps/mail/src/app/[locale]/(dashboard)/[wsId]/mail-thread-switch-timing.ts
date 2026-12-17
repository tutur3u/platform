/**
 * User Timing for opening a thread: `mail:thread-switch` spans the selection
 * to the commit that first shows that thread's content. Entries carry no
 * thread ids or content and are never reported over the network; read them
 * with a PerformanceObserver or `performance.getEntriesByName`.
 */
export const MAIL_THREAD_SWITCH_MEASURE = 'mail:thread-switch';
const SELECTED_MARK = 'mail:thread-selected';
const CONTENT_MARK = 'mail:thread-content';

let pending = false;

function timing() {
  return typeof performance !== 'undefined' &&
    typeof performance.mark === 'function' &&
    typeof performance.measure === 'function'
    ? performance
    : null;
}

export function markMailThreadSelected() {
  const perf = timing();
  if (!perf) return;
  perf.clearMarks(SELECTED_MARK);
  perf.mark(SELECTED_MARK);
  pending = true;
}

/** Called from the reader's layout effect when a thread's content commits. */
export function markMailThreadContentCommitted() {
  const perf = timing();
  if (!perf || !pending) return;
  pending = false;
  perf.clearMarks(CONTENT_MARK);
  perf.mark(CONTENT_MARK);
  // Keep only the latest span so the entry buffer stays bounded.
  perf.clearMeasures(MAIL_THREAD_SWITCH_MEASURE);
  perf.measure(MAIL_THREAD_SWITCH_MEASURE, SELECTED_MARK, CONTENT_MARK);
}
