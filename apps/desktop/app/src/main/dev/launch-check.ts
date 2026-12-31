import { lstatSync, linkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A fresh private directory belongs to one LaunchServices request. Never
 * include data, paths, or the cause of a refusal in the receipt. */
export function reportPlanner(
  folder: string | undefined,
  build: number | null,
  ready: boolean
): void {
  if (
    !folder ||
    !/^\/private\/tmp\/tuturuuu-dev-[a-zA-Z0-9_]{8}$/.test(folder) ||
    !build
  )
    return;
  try {
    const info = lstatSync(folder);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid?.() ||
      info.mode & 0o077
    )
      return;
    const pending = join(folder, 'pending');
    writeFileSync(
      pending,
      `${process.pid}:${build}:${ready ? 'ready' : 'closed'}`,
      {
        mode: 0o600,
        flag: 'wx',
      }
    );
    linkSync(pending, join(folder, 'planner'));
  } catch {
    // A missing receipt fails the install check without interrupting the app.
  }
}
