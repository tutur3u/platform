const RETRY_PAUSE_MS = 200;

/**
 * Runs a database read and, when it fails, once more after a short pause.
 * The second answer counts, whatever it is.
 */
export async function readWithRetry<Result extends { error: unknown }>(
  read: () => PromiseLike<Result>
): Promise<Result> {
  const first = await read();
  if (!first.error) return first;
  await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
  return read();
}
