import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

export function errno(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

export function processAlive(pid?: number) {
  if (!pid || pid < 1) return false;
  return processTargetAlive(pid);
}

export function processTargetAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !errno(error, 'ESRCH');
  }
}

// Process liveness and ancestry decide admission. Use a system executable and
// a fixed locale and timezone, with no caller-supplied loader environment.
const psCandidates = ['/bin/ps', '/usr/bin/ps'];
export function trustedPs(args: string[], timeout: number) {
  const ps = psCandidates.find((path) => existsSync(path));
  if (!ps)
    throw new Error('No trusted ps executable at /bin/ps or /usr/bin/ps.');
  return execFileSync(ps, args, {
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { LC_ALL: 'C', TZ: 'UTC0' },
  });
}

export const processStartIdentityFormat =
  /^(?:linux:[0-9a-f-]{36}|ps):[0-9]+$/u;

export function processStartIdentity(pid: number): string | undefined {
  try {
    if (process.platform === 'linux') {
      const boot = readFileSync(
        '/proc/sys/kernel/random/boot_id',
        'utf8'
      ).trim();
      const text = readFileSync(`/proc/${pid}/stat`, 'utf8');
      // The comm field can contain spaces and parentheses. Field 22 follows it.
      const ticks = text.slice(text.lastIndexOf(')') + 2).split(' ')[19];
      const identity = `linux:${boot}:${ticks}`;
      return processStartIdentityFormat.test(identity) ? identity : undefined;
    }
    // Darwin ps reports start time at one-second resolution. An equal
    // timestamp is treated as the original process still being present.
    const started = trustedPs(
      ['-p', String(pid), '-o', 'lstart='],
      2000
    ).trim();
    if (
      !/^[A-Z][a-z]{2} [A-Z][a-z]{2} +[0-9]{1,2} [0-9]{2}:[0-9]{2}:[0-9]{2} [0-9]{4}$/u.test(
        started
      )
    )
      return undefined;
    const identity = `ps:${Date.parse(`${started} UTC`)}`;
    return processStartIdentityFormat.test(identity) ? identity : undefined;
  } catch {
    return undefined;
  }
}
