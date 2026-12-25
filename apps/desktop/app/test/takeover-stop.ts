import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

/**
 * Moves the data of a separate Lumen, and is stopped at one step of it. A step is
 * a call that changes something on the disk. `kill` ends the process just before
 * the step. With `full`, the disk takes nothing more from this step on.
 */
const [home = '', kind = '', step = ''] = process.argv.slice(2);
let steps = 0;
let isMoving = false;

const CHANGES = [
  ...['copyFileSync', 'mkdirSync', 'renameSync', 'rmSync'],
  ...['symlinkSync', 'writeFileSync'],
];
const calls = fs as unknown as Record<string, (...given: unknown[]) => unknown>;
for (const name of CHANGES) {
  const change = calls[name];
  if (!change) throw new Error(`Node has no ${name}`);
  calls[name] = (...given) => {
    if (isMoving) {
      steps += 1;
      if (kind === 'kill' && steps === Number(step)) {
        process.kill(process.pid, 'SIGKILL');
        // Nothing more happens, however late the signal comes.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      }
      // A full disk still lets files go.
      if (kind === 'full' && steps >= Number(step) && name !== 'rmSync')
        throw Object.assign(new Error('No space left'), { code: 'ENOSPC' });
    }
    return change.apply(fs, given);
  };
}
// The modules below take the names from here.
syncBuiltinESMExports();

const { aTakeover } = await import('./takeover-help.ts');
const { takeover, run, asked } = aTakeover(home);
isMoving = true;
let why: string | null = await run();
if (why === null)
  try {
    takeover.opened();
  } catch {
    why = 'failed';
  }
isMoving = false;
process.stdout.write(JSON.stringify({ steps, why, asked: asked.length }));
