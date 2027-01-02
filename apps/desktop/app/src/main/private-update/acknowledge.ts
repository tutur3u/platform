import { join } from 'node:path';
import type { AppWindow } from '../app-window.ts';
import { isLocked } from '../lock/state.ts';
import { receipt } from './helper.ts';
import { pin } from './policy.ts';
import { awaitConfirmed } from './recover.ts';
import { codeHash, directory, info, read, slot } from './stage.ts';
import { awaitStartup } from '../update-core/startup.ts';

type Host = {
  current(): AppWindow | null;
  refused(): Promise<string | null>;
};

// A receipt belongs to one direct launch, one signed build and one slot.
// A lock screen, unresponsive renderer or failed native identity is no proof.
export async function acknowledge(
  host: Host,
  root: string,
  live: string,
  trial: string
) {
  const match = /^(stage-[a-f0-9]{40}):([a-f0-9]{48}):([1-9]\d{0,8})$/.exec(
    trial
  );
  if (!match || (await host.refused())) return;
  directory(root);
  const folder = join(root, match[1]!);
  directory(folder);
  const expected = pin(read(join(folder, 'manifest.json')), process.arch);
  if (
    slot(root, expected) !== folder ||
    expected.build !== match[3] ||
    (await info(live)).TuturuuuBuild !== expected.build ||
    (await codeHash(live, process.arch)) !== expected.cdHash
  )
    return;
  await awaitStartup(async () => {
    const window = host.current();
    if (!window) return false;
    const ready = () =>
      window === host.current() &&
      !window.window.isDestroyed() &&
      !isLocked() &&
      window.planner?.ready() === true;
    // It looks for as long as this app runs, so it brings nothing forward.
    return ready() && (await window.planner?.healthy()) === true && ready();
  });
  receipt(folder, match[2]!, expected.build);
  // Only the record of the helper counts. Without it the next start goes back,
  // so no other update may begin here.
  return awaitConfirmed(folder, expected);
}
