// Entry point for a child process in which waiting for a contended lock is the only
// pending work. It ends through its own handler with exit code 42 when the lock is busy.
import { withFileLockAsync } from '../../src/secrets/file-lock';

const [lockPath, waitMs] = process.argv.slice(2) as [string, string];

try {
  await withFileLockAsync(lockPath, async () => {}, { waitMs: Number(waitMs) });
  console.log('entered');
  process.exitCode = 1;
} catch (error) {
  const code = (error as { code?: string }).code;
  console.log(code);
  process.exitCode = code === 'key_file_busy' ? 42 : 1;
}
