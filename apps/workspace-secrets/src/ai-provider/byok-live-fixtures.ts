import { constants, open } from 'node:fs/promises';
import { resolve } from 'node:path';

export const keyDirectory =
  !('CI' in process.env) &&
  !('GITHUB_ACTIONS' in process.env) &&
  process.env.BYOK_LIVE === '1'
    ? process.env.BYOK_LIVE_KEY_DIR
    : undefined;

export async function readPrivateFile(path: string, maxBytes: number) {
  // Open and inspect the same descriptor before reading. Reject symlinks and
  // never reveal a provider key, the input path, or a raw filesystem error.
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw new Error('Could not open the private input file');
  });
  if (!handle) return null;
  try {
    const stats = await handle.stat();
    check(
      stats.isFile() &&
        stats.uid === process.getuid?.() &&
        (stats.mode & 0o7777) === 0o600 &&
        stats.size > 0 &&
        stats.size <= maxBytes,
      'Invalid private input file ownership, mode, or size'
    );
    const bytes = await handle.readFile();
    try {
      return bytes.toString('utf8').trim();
    } finally {
      bytes.fill(0);
    }
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new Error('Could not read the private input file');
  } finally {
    await handle.close();
  }
}

class CheckFailure extends Error {}

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

export async function step<T>(label: string, operation: () => Promise<T>) {
  const started = performance.now();
  try {
    const result = await operation();
    console.info(`PASS ${label} ${Math.round(performance.now() - started)} ms`);
    return result;
  } catch (error) {
    const detail =
      error instanceof CheckFailure ? error.message : 'Unexpected test failure';
    console.info(
      `FAIL ${label} ${Math.round(performance.now() - started)} ms (${detail})`
    );
    throw new CheckFailure(detail);
  }
}

export async function readKey(file: string) {
  if (!keyDirectory) return null;
  const key = await readPrivateFile(resolve(keyDirectory, file), 4096);
  if (key === null) return null;
  check(/^[!-~]{8,4096}$/u.test(key), 'Invalid provider key file format');
  return key;
}
