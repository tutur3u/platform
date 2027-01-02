import { setTimeout as delay } from 'node:timers/promises';

/** From then on something is wrong or the app is locked, so it looks less often. */
const SLOW_AFTER_MS = 90_000;

/**
 * Resolves once the app is healthy, however long that takes. The swap helper
 * waits for as long as this process runs, so an unlock after an hour is still
 * in time. The first look leaves the pages ten seconds to open.
 */
export async function awaitStartup(
  healthy: () => Promise<boolean>,
  elapsed = () => process.uptime() * 1000,
  pause: (ms: number) => Promise<void> = delay
): Promise<true> {
  if (elapsed() < 10_000) await pause(10_000 - elapsed());
  while (!(await healthy()))
    await pause(elapsed() < SLOW_AFTER_MS ? 2_000 : 10_000);
  return true;
}
