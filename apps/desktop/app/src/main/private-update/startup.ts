import { setTimeout as delay } from 'node:timers/promises';

// The swap helper waits 90 seconds from spawn. Include identity checks and
// renderer startup in that same budget and leave time to publish the receipt.
export async function awaitStartup(
  healthy: () => Promise<boolean>,
  elapsed = () => process.uptime() * 1000,
  pause: (ms: number) => Promise<void> = delay
): Promise<boolean> {
  const remaining = () => 85_000 - elapsed();
  if (elapsed() < 10_000) await pause(10_000 - elapsed());
  while (remaining() > 0) {
    if (await healthy()) return remaining() > 0;
    if (remaining() > 0) await pause(Math.min(2000, remaining()));
  }
  return false;
}
