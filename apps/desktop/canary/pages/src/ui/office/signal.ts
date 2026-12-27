/**
 * Runs once at a time. The app's signal can come several times in a row and does not say why, so one that comes during a
 * run leads to one more run afterwards. A run that fails ends like any other: the next signal starts a new one.
 */
export function oneAtATime(run: () => Promise<unknown>): () => void {
  let isRunning = false;
  let isWanted = false;
  const start = async () => {
    isRunning = true;
    do {
      isWanted = false;
      await run().catch(() => {});
    } while (isWanted);
    isRunning = false;
  };
  return () => {
    isWanted = true;
    if (!isRunning) void start();
  };
}
