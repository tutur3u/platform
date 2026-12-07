// Error classes whose names carry no provider or request data.
const SAFE_NAMES = new Set([
  'AbortError',
  'AssertionError',
  'Error',
  'SyntaxError',
  'TimeoutError',
  'TypeError',
]);

/**
 * A log-safe category for a caught error: its message only when the message
 * is one of the caller's fixed strings, otherwise its class name. Messages of
 * other errors can quote response bodies, headers, URLs or command output, so
 * they never reach the log.
 */
export function errorCategory(error, fixedMessages = new Set()) {
  // Node appends compared values to an assertion's own message line.
  const [head] = String(error?.message ?? '').split('\n', 1);
  if (fixedMessages.has(head)) return head;
  return SAFE_NAMES.has(error?.name) ? error.name : 'unclassified';
}
