// Child process: takes the key file lock if it can, holds it for a while, and
// prints whether it got in or the error code it ended with. It stands in for a
// second Lumen process that tries to recover a lock left behind.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLock } from '../../src/secrets/file-lock';

const [home, ready, done, holdMs, waitMs] = process.argv.slice(2) as [string, string, string, string, string];
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

try {
  withFileLock(
    join(home, 'secrets.json.lock'),
    () => {
      writeFileSync(ready, 'inside');
      sleep(Number(holdMs));
      writeFileSync(done, 'outside');
    },
    { waitMs: Number(waitMs) }
  );
  console.log('entered');
} catch (error) {
  console.log((error as { code?: string }).code);
}
