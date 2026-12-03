/** Wait before the single retry of a transient analysis failure. */
export const ANALYSIS_RETRY_AFTER_MS = 1500;

/** A gateway or provider outage worth one retry, not a refusal. */
export function isTransientAnalysisFailure(error: unknown) {
  const status = (error ?? ({} as { status?: unknown })) as {
    status?: unknown;
  };
  return (
    status.status === 502 || status.status === 503 || status.status === 504
  );
}

/**
 * Runs an analysis request and, after a brief gateway or provider outage,
 * tries it once more; every other failure, including the room's busy lease,
 * reaches the caller at once.
 */
export async function withTransientRetry<T>(
  run: () => Promise<T>,
  waitMs = ANALYSIS_RETRY_AFTER_MS
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isTransientAnalysisFailure(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return run();
  }
}
