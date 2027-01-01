import { execFile } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';

const TMUTIL = '/usr/bin/tmutil';
/**
 * `tmutil` marks a folder within about a second, and on some Macs it then stays
 * for ten more. So the answer comes from the mark and not from its end.
 */
const LIMIT_MS = 30_000;
const LOOK_MS = 250;

const run = promisify(execFile);
const options = {
  timeout: LIMIT_MS,
  killSignal: 'SIGKILL',
  maxBuffer: 4096,
  env: { LANG: 'C', LC_ALL: 'C' },
} as const;

export type Backups = {
  exclude(folder: string): Promise<unknown>;
  isExcluded(folder: string): Promise<boolean>;
};
const timeMachine: Backups = {
  exclude: (folder) => run(TMUTIL, ['addexclusion', folder], options),
  async isExcluded(folder) {
    const { stdout } = await run(TMUTIL, ['isexcluded', folder], options);
    return /^\s*\[Excluded\]\s/.test(stdout);
  },
};

/** Out of the backups of Time Machine. Throws unless that is certain. */
export async function outOfBackups(
  folder: string,
  { exclude, isExcluded }: Backups = timeMachine,
  limit = LIMIT_MS
): Promise<void> {
  if (await isExcluded(folder)) return;
  let hasEnded = false;
  const marking = exclude(folder)
    .catch(() => {})
    .finally(() => {
      hasEnded = true;
    });
  const until = Date.now() + limit;
  for (;;) {
    // Taken first: after its end, one more look is the last word.
    const isLast = hasEnded || Date.now() >= until;
    if (await isExcluded(folder)) return;
    if (isLast) throw new Error('It is in the backups');
    await Promise.race([marking, pause(LOOK_MS)]);
  }
}
