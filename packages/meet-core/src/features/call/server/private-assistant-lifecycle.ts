/** Validate room lifecycle during a provider request without overlapping checks. */
export function watchPrivateAssistantLifecycle(
  signal: AbortSignal,
  checkConsent: () => Promise<void>
) {
  const ended = new AbortController();
  let pending = false;
  const combined = AbortSignal.any([signal, ended.signal]);
  const interval = setInterval(() => {
    if (pending || combined.aborted) return;
    pending = true;
    void checkConsent()
      .catch((error: unknown) => ended.abort(error))
      .finally(() => {
        pending = false;
      });
  }, 5000);
  return { signal: combined, dispose: () => clearInterval(interval) };
}
