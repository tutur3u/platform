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

export interface ZombieProbeOverrides {
  platform?: NodeJS.Platform;
  readProcStat?: (pid: number) => string;
  runPs?: (pid: number) => string;
}

// A zombie process has exited and cannot execute instructions or be reused
// before its parent reaps it. Probe errors fail closed (treated as not zombie).
export function processIsZombie(
  pid: number,
  probes?: ZombieProbeOverrides
): boolean {
  if (!Number.isInteger(pid) || pid < 1) return false;
  const platform = probes?.platform ?? process.platform;
  try {
    if (platform === 'linux') {
      const text = probes?.readProcStat
        ? probes.readProcStat(pid)
        : readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = text.lastIndexOf(')');
      if (closeParen < 0) return false;
      const state = text.slice(closeParen + 2).split(' ')[0];
      return state === 'Z';
    }
    const state = (
      probes?.runPs
        ? probes.runPs(pid)
        : trustedPs(['-p', String(pid), '-o', 'stat='], 2000)
    ).trim();
    return /^Z/u.test(state);
  } catch {
    return false;
  }
}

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

export function processGroupAlive(pid: number) {
  try {
    process.kill(-pid, 0);
  } catch (error) {
    return !errno(error, 'ESRCH');
  }
  try {
    return trustedPs(['-axo', 'pgid=,stat='], 3000)
      .split('\n')
      .some((row) => {
        const [group, state] = row.trim().split(/\s+/);
        return Number(group) === pid && state && !state.startsWith('Z');
      });
  } catch {
    return true;
  }
}

export interface ProcessLineage {
  pids: Set<number>;
  group?: number;
}
let lineage: ProcessLineage | undefined;
// Ancestors only change when they exit, so a successful snapshot is reused.
// Failed snapshots are not cached; callers retry on their next check.
export function processLineage(refresh = false): ProcessLineage | undefined {
  if (lineage && !refresh) return lineage;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = trustedPs(['-axo', 'pid=,ppid=,pgid='], 5000)
        .trim()
        .split('\n');
      const table = new Map<number, { parent: number; group: number }>();
      for (const row of rows) {
        const [child, parent, group] = row.trim().split(/\s+/).map(Number);
        if (child && parent) table.set(child, { parent, group: group || 0 });
      }
      const pids = new Set<number>();
      let parent = process.ppid;
      while (parent > 1 && !pids.has(parent)) {
        pids.add(parent);
        parent = table.get(parent)?.parent || 1;
      }
      lineage = { pids, group: table.get(process.pid)?.group || undefined };
      return lineage;
    } catch {
      /* Retry once; missing evidence never permits nesting by itself. */
    }
  }
  // Linux without a trusted ps: the kernel's /proc is not PATH-controlled.
  const fallback = procLineage();
  if (fallback) lineage = fallback;
  return fallback;
}
// Parent and process group from /proc/<pid>/stat. The command name (field 2)
// may contain spaces and parentheses, so fields are read after its last ')'.
function procStat(pid: number | 'self') {
  const text = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const parent = Number(fields[1]);
  const group = Number(fields[2]);
  if (!Number.isInteger(parent) || !Number.isInteger(group))
    throw new Error('unreadable /proc stat');
  return { parent, group };
}
export function procLineage(): ProcessLineage | undefined {
  if (process.platform !== 'linux') return undefined;
  try {
    const pids = new Set<number>();
    let parent = process.ppid;
    while (parent > 1 && !pids.has(parent)) {
      pids.add(parent);
      try {
        parent = procStat(parent).parent || 1;
      } catch {
        // The ancestor exited between reads; the chain above it is gone.
        break;
      }
    }
    return { pids, group: procStat('self').group || undefined };
  } catch {
    return undefined;
  }
}
export function isAncestor(pid: number) {
  return processLineage()?.pids.has(pid) ?? false;
}
