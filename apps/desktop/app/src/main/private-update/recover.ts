import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { type Armed, armed, READY_LIMIT_MS } from '../update-core/armed.ts';
import {
  awaitConfirmed,
  isConfirmed,
  isPutOff,
  isUnderWay,
  leftCopies as leftIn,
  pendingSwap as pendingIn,
  type Swap,
} from '../update-core/journal.ts';
import { DISCARD, RECOVER } from './helper.ts';
import { ID, NAME, requirement } from './policy.ts';
import { run } from './stage.ts';

export { awaitConfirmed, isConfirmed, isPutOff, isUnderWay, type Swap };
export const pendingSwap = (root: string, live: string) =>
  pendingIn(root, live, NAME);
export const leftCopies = (root: string, live: string) =>
  leftIn(root, live, NAME);

export const recoverArgs = (live: string, swap: Swap, pid: number) => [
  ...['--disable-gems', '-e', RECOVER, '--'],
  ...[live, join(swap.folder, NAME), String(pid)],
  ...[requirement(ID, swap.oldHash), requirement(ID, swap.newHash)],
  ...[requirement(ID + '.engine'), swap.sha256],
  ...[swap.original, swap.candidate, swap.before, swap.after],
];

/** Rejects if the way back is not ready, and then the app has to stay. */
export function goBack(live: string, swap: Swap): Promise<Armed> {
  const child = spawn('/usr/bin/ruby', recoverArgs(live, swap, process.pid), {
    cwd: '/',
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      LC_ALL: 'en_US.UTF-8',
      PATH: '/usr/bin:/bin',
    },
  });
  return armed(child, READY_LIMIT_MS);
}

export const discardArgs = (live: string, swap: Swap) => [
  ...['--disable-gems', '-e', DISCARD, '--'],
  ...[live, join(swap.folder, NAME), String(process.pid)],
  ...[swap.original, swap.candidate, swap.after, swap.sha256],
];

/** A copy that can't be deleted now waits for the next start. */
export async function discardLeft(root: string, live: string): Promise<void> {
  try {
    for (const swap of leftCopies(root, live))
      await run('/usr/bin/ruby', discardArgs(live, swap));
  } catch {
    console.warn('[updates] An unused build is still on this Mac');
  }
}
