import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const GiB = 1024 ** 3;
const execute = promisify(execFile);

// Constant program, absolute executable and path argument. No shell or
// interpolation of the job's cwd, and no developer tools required.
const script = `
ObjC.import('Foundation');
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const value = Ref();
  if (!url.getResourceValueForKeyError(value,
    $.NSURLVolumeAvailableCapacityForImportantUsageKey, null)) return '';
  return String(ObjC.unwrap(value[0]));
}`;

export interface MacCapacity {
  // null means Foundation failed: keep the existing physical admission gate.
  importantBytes?: number | null;
}

export async function macCapacity(
  path: string,
  totalBytes: number
): Promise<MacCapacity> {
  if (process.platform !== 'darwin') return {};
  try {
    const { stdout } = await execute(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script, resolve(path)],
      { timeout: 900, killSignal: 'SIGKILL', maxBuffer: 1024, env: {} }
    );
    const bytes = Number(stdout.trim());
    if (
      /^\d+$/.test(stdout.trim()) &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= totalBytes
    )
      return { importantBytes: bytes };
  } catch {
    // Unsupported volumes, timeouts and missing tools fall back to statfs.
  }
  return { importantBytes: null };
}

export function physicalFloor(env: NodeJS.ProcessEnv) {
  const raw = env.TTR_RESOURCES_WRITE_GIB;
  if (raw === undefined) return 15 * GiB;
  const amount = Number(raw);
  if (
    !raw.trim() ||
    amount < 0 ||
    !Number.isSafeInteger(Math.ceil(amount * GiB) + 13 * GiB)
  )
    throw new Error(
      'TTR_RESOURCES_WRITE_GIB must be a finite nonnegative GiB estimate.'
    );
  return Math.max(15, amount + 13) * GiB;
}
