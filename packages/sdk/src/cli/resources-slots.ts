import { randomUUID } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  acquireReclaimFence,
  retireAdmission,
} from './resources-admission-fence';
import { assertBudgetLaunchers } from './resources-compatibility';
import {
  type ResourceConfig,
  readResourceConfig,
  resourceMaxLanes,
} from './resources-config';
import type { ResourcePriority } from './resources-priority';
import {
  errno,
  processAlive,
  processTargetAlive,
  trustedPs,
} from './resources-process';

export {
  errno,
  processAlive,
  processTargetAlive,
  trustedPs,
} from './resources-process';

const ownerSchema = z.object({
  scheduler: z.literal(2).optional(),
  pid: z.number().int().positive(),
  childPid: z.number().int().positive().optional(),
  token: z.string().min(1),
  cwd: z.string(),
  tool: z.string(),
  command: z.string().optional(),
  priority: z.string().optional(),
  queuedAt: z.string(),
  startedAt: z.string().optional(),
  burstUnavailable: z.literal(true).optional(),
  limits: z
    .object({
      vitestWorkers: z.number().int().positive(),
      buildJobs: z.number().int().positive(),
    })
    .optional(),
  // Declared budget demand (project share, worker tokens, memory). Older
  // schedulers strip it; owners without it retain their recorded worker cost.
  demand: z
    .object({
      project: z.string().min(1),
      tokens: z.number().int().positive(),
      memoryGiB: z.number().nonnegative(),
    })
    .optional(),
});
export type ResourceOwner = z.infer<typeof ownerSchema>;
export type OwnerState =
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'owner'; owner: ResourceOwner };
export const initializationGrace = 30_000;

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
export function ownerAlive(owner: ResourceOwner) {
  return (
    processAlive(owner.pid) ||
    processAlive(owner.childPid) ||
    (owner.childPid !== undefined && processGroupAlive(owner.childPid))
  );
}
export async function ownerState(path: string): Promise<OwnerState> {
  try {
    const parsed = ownerSchema.safeParse(
      JSON.parse(await readFile(path, 'utf8'))
    );
    return parsed.success
      ? { kind: 'owner', owner: parsed.data }
      : { kind: 'invalid' };
  } catch (error) {
    return errno(error, 'ENOENT') || errno(error, 'ENOTDIR')
      ? { kind: 'missing' }
      : { kind: 'invalid' };
  }
}
export async function readOwner(path: string) {
  const state = await ownerState(path);
  return state.kind === 'owner' ? state.owner : undefined;
}
export const admittedMarker = 'TTR_RESOURCES_ADMITTED';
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
// The owned launcher is a detached session and group leader, so a process in
// its group descends from the admitted job even after an intermediate parent
// exits and the process is reparented.
function descendsFrom(owner: ResourceOwner, evidence: ProcessLineage) {
  return (
    (processAlive(owner.pid) && evidence.pids.has(owner.pid)) ||
    (owner.childPid !== undefined &&
      processAlive(owner.childPid) &&
      (evidence.pids.has(owner.childPid) || evidence.group === owner.childPid))
  );
}
export function newOwner(
  tool: string,
  command?: string,
  priority?: ResourcePriority
): ResourceOwner {
  return {
    scheduler: 2,
    pid: process.pid,
    token: randomUUID(),
    cwd: process.cwd(),
    tool,
    ...(command ? { command } : {}),
    ...(priority ? { priority } : {}),
    queuedAt: new Date().toISOString(),
  };
}
async function resourceDirectory(path: string) {
  try {
    const info = await stat(path);
    if (!info.isDirectory())
      throw new Error(`Invalid resource directory: ${path}`);
    return info;
  } catch (error) {
    if (errno(error, 'ENOENT') || errno(error, 'ENOTDIR')) return undefined;
    throw error;
  }
}

async function reclaimMutex(path: string) {
  const directory = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY
  );
  try {
    const identity = await directory.stat();
    const before = await ownerState(join(path, 'owner.json'));
    if (before.kind === 'invalid')
      throw new Error('Malformed admission mutex; admission is closed.');
    if (before.kind === 'owner' && ownerAlive(before.owner)) return;
    if (before.kind === 'owner' && before.owner.tool === 'rollout') {
      const mutated = await lstat(join(path, 'mutation.json'))
        .then(() => true)
        .catch((error) => {
          if (errno(error, 'ENOENT')) return false;
          throw error;
        });
      if (mutated)
        throw new Error(
          'Interrupted SDK rollout; admission remains closed. Run its backed-up rollback.sh before admitting work.'
        );
    }
    if (
      before.kind === 'missing' &&
      Date.now() - identity.mtimeMs <= initializationGrace
    )
      return;

    const release = await acquireReclaimFence(path, true);
    if (!release) return;
    try {
      const currentIdentity = await stat(path);
      const current = await ownerState(join(path, 'owner.json'));
      if (
        identity.ino !== currentIdentity.ino ||
        identity.dev !== currentIdentity.dev ||
        current.kind !== before.kind ||
        (current.kind === 'owner' &&
          (ownerAlive(current.owner) ||
            before.kind !== 'owner' ||
            current.owner.token !== before.owner.token))
      )
        return;

      await retireAdmission(path);
    } finally {
      await release();
    }
  } finally {
    await directory.close();
  }
}
// Legacy schedulers reject unknown slot names, even after all owners drain.
// Keep this marker across config changes; downgrades require an idle migration.
export const budgetFence = 'budget-v3';
async function validBudgetFence(path: string) {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
    );
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.size !== 2 ||
      (await file.readFile('utf8')) !== '3\n'
    )
      throw new Error(
        'Malformed budget compatibility fence; admission is closed.'
      );
    return true;
  } catch (error) {
    if (errno(error, 'ENOENT')) return false;
    throw error;
  } finally {
    await file?.close();
  }
}
async function publishBudgetFence(home: string) {
  // The admission lock is held: no live publisher can own one of these stages.
  for (const name of await readdir(home)) {
    if (/^budget-fence\..+\.tmp$/u.test(name))
      await rm(join(home, name), { force: true });
  }
  const slots = join(home, 'slots');
  const target = join(slots, budgetFence);
  if (await validBudgetFence(target)) return;
  await assertBudgetLaunchers(home);
  await mkdir(slots, { recursive: true, mode: 0o700 });
  const staged = join(home, `budget-fence.${randomUUID()}.tmp`);
  try {
    const file = await open(staged, 'wx', 0o600);
    try {
      await file.writeFile('3\n');
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(staged, target);
      process.stderr.write(
        '[ttr resources] Published budget protocol 3. ttr 0.28.0 and old shims are now incompatible ("Unknown resource slot"). Upgrade every global CLI and refresh shims with setup using the existing roots. Idle rollback requires stopping all new clients and removing slots/budget-v3 per the runbook.\n'
      );
    } catch (error) {
      if (!errno(error, 'EEXIST')) throw error;
      if (!(await validBudgetFence(target)))
        throw new Error(
          'Budget compatibility fence disappeared; admission is closed.'
        );
    }
  } finally {
    await rm(staged, { force: true });
  }
}

export async function withAdmission<T>(
  home: string,
  action: () => Promise<T>,
  cancelled = () => false,
  purpose: 'admission' | 'setup' = 'admission'
): Promise<T | undefined> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const path = join(home, 'admission');
  const owner = newOwner('admission');
  const staged = join(home, `admission.${owner.token}.tmp`);
  await writeFile(staged, `${JSON.stringify(owner)}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  let release: (() => Promise<void>) | undefined;
  try {
    while (!release) {
      if (cancelled()) return undefined;
      try {
        await mkdir(path, { mode: 0o700 });
      } catch (error) {
        if (!errno(error, 'EEXIST')) throw error;
        await reclaimMutex(path).catch((error) => {
          if (!errno(error, 'ENOENT')) throw error;
        });
        await sleep(25);
        continue;
      }
      // Hold the inode open; reuse the reclaim fence during owner publication.
      // Reclaim cannot remove an initializing directory while this fence exists.
      const directory = await open(
        path,
        constants.O_RDONLY | constants.O_DIRECTORY
      ).catch((error) => {
        if (errno(error, 'ENOENT')) return undefined;
        throw error;
      });
      if (!directory) continue;
      let fence: (() => Promise<void>) | undefined;
      try {
        const identity = await directory.stat();
        fence = await acquireReclaimFence(path, false);
        if (!fence) continue;
        const before = await stat(path);
        if (identity.ino !== before.ino || identity.dev !== before.dev)
          continue;
        if ((await ownerState(join(path, 'owner.json'))).kind !== 'missing')
          continue;
        await link(staged, join(path, 'owner.json'));
        const current = await stat(path);
        const published = await readOwner(join(path, 'owner.json'));
        if (
          identity.ino === current.ino &&
          identity.dev === current.dev &&
          published?.token === owner.token
        )
          release = fence;
      } catch (error) {
        if (!errno(error, 'ENOENT') && !errno(error, 'EEXIST')) throw error;
      } finally {
        try {
          if (!release) await fence?.();
        } finally {
          await directory.close();
        }
      }
    }
    if (purpose === 'admission') await publishBudgetFence(home);
    return await action();
  } finally {
    try {
      if (
        release &&
        (await readOwner(join(path, 'owner.json')))?.token === owner.token
      )
        await retireAdmission(path);
    } finally {
      try {
        await release?.();
      } finally {
        await rm(staged, { force: true });
      }
    }
  }
}

// Only setup may reenter an operator-held maintenance mutex. Queue admission
// deliberately never consults this capability.
export async function hasSetupMaintenanceLease(
  home: string,
  env: NodeJS.ProcessEnv = process.env
) {
  const token = env.TTR_RESOURCES_MAINTENANCE;
  if (!token) return false;
  const owner = await readOwner(join(home, 'admission', 'owner.json'));
  return Boolean(
    owner?.tool === 'rollout' &&
    owner.scheduler === 2 &&
    owner.token === token &&
    processAlive(owner.pid) &&
    processLineage(true)?.pids.has(owner.pid)
  );
}

export async function numberedSlotPaths(
  home: string,
  configured?: ResourceConfig
) {
  const config = configured ?? (await readResourceConfig(home));
  const maxLanes = config ? resourceMaxLanes(config) : 1;
  const slots = join(home, 'slots');
  const names: string[] = await readdir(slots).catch((error) => {
    if (errno(error, 'ENOENT')) return [];
    throw error;
  });
  if (
    names.includes(budgetFence) &&
    (await readFile(join(slots, budgetFence), 'utf8')) !== '3\n'
  )
    throw new Error(
      'Malformed budget compatibility fence; admission is closed.'
    );
  if (
    names
      .filter((name) => name !== budgetFence)
      .some(
        (name) => !/^(0|[1-9]|1[0-5])$/.test(name) || Number(name) >= maxLanes
      )
  )
    throw new Error(
      'Unknown resource slot; admission is closed. A slots/budget-v3 marker requires a newer ttr: upgrade the global CLI and refresh shims with ttr resources setup using the existing roots. For rollback, first drain all work and follow the resource budget rollback runbook.'
    );
  return Array.from({ length: maxLanes }, (_, i) => join(slots, String(i)));
}

export function ownerAndGroupGone({ pid, childPid }: ResourceOwner) {
  // Only a kernel ESRCH proves absence. In particular, an incomplete ps
  // snapshot or an inaccessible process must never make a receipt eligible.
  return (
    pid <= 0x7fffffff &&
    !processAlive(pid) &&
    (childPid === undefined ||
      (childPid <= 0x7fffffff &&
        !processAlive(childPid) &&
        !processTargetAlive(-childPid)))
  );
}

async function deadSlotReceipt(path: string) {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    if (!(await lstat(path)).isDirectory())
      throw new Error(`Invalid resource directory: ${path}`);
    file = await open(
      join(path, 'owner.json'),
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
    );
    if (!(await file.stat()).isFile())
      throw new Error('Malformed resource owner; reclaim is closed.');
    const receipt = await file.readFile();
    let data: unknown;
    try {
      data = JSON.parse(receipt.toString('utf8'));
    } catch {
      throw new Error('Malformed resource owner; reclaim is closed.');
    }
    const parsed = ownerSchema.safeParse(data);
    if (!parsed.success)
      throw new Error('Malformed resource owner; reclaim is closed.');
    return ownerAndGroupGone(parsed.data) ? { path, receipt } : undefined;
  } catch (error) {
    if (errno(error, 'ENOENT')) return undefined;
    throw error;
  } finally {
    await file?.close();
  }
}

async function deadResourceSlots(home: string) {
  const slots = await lstat(join(home, 'slots')).catch((error) => {
    if (errno(error, 'ENOENT')) return undefined;
    throw error;
  });
  if (!slots) return [];
  if (!slots.isDirectory())
    throw new Error('Invalid resource slots directory; reclaim is closed.');
  const dead = await Promise.all(
    (await numberedSlotPaths(home)).map(deadSlotReceipt)
  );
  return dead.filter((entry) => entry !== undefined);
}

// Call only while holding the admission mutex (or its setup maintenance lease).
export async function reclaimDeadResourceSlots(home: string) {
  const reclaimed: { path: string; backup: string }[] = [];
  const backups = join(home, 'backups', 'reclaimed-slots');
  for (const { path, receipt } of await deadResourceSlots(home)) {
    await mkdir(backups, { recursive: true, mode: 0o700 });
    const backup = join(backups, `${basename(path)}-${randomUUID()}.json`);
    const file = await open(backup, 'wx', 0o600);
    try {
      await file.writeFile(receipt);
      await file.sync();
    } finally {
      await file.close();
    }
    const current = await deadSlotReceipt(path);
    if (!current?.receipt.equals(receipt)) continue;
    await rm(path, { recursive: true });
    reclaimed.push({ path, backup });
  }
  return reclaimed;
}

export async function reclaimResourceSlots(home: string, apply: boolean) {
  if (!apply)
    return (await deadResourceSlots(home)).map(({ path }) => ({ path }));
  // Recovery has to work with stale launchers and before fence publication.
  return (
    (await withAdmission(
      home,
      () => reclaimDeadResourceSlots(home),
      () => false,
      'setup'
    )) ?? []
  );
}

export async function occupancy(
  home: string,
  reclaim = false,
  configured?: ResourceConfig
) {
  const paths = await numberedSlotPaths(home, configured);
  const owners: ResourceOwner[] = [];
  const ownerSlots: string[] = [];
  const occupied: string[] = [];
  let legacy = false;
  let initializing = false;
  for (const path of [join(home, 'lock'), ...paths]) {
    if (!(await resourceDirectory(path))) continue;
    const state = await ownerState(join(path, 'owner.json'));
    const initializingDirectory =
      state.kind === 'missing' ? await resourceDirectory(path) : undefined;
    if (state.kind === 'missing' && !initializingDirectory) continue;
    if (state.kind === 'invalid')
      throw new Error('Malformed resource owner; admission is closed.');
    if (state.kind === 'owner' && ownerAlive(state.owner)) {
      owners.push(state.owner);
      ownerSlots.push(path);
      occupied.push(path);
    } else if (
      initializingDirectory &&
      Date.now() - initializingDirectory.mtimeMs <= initializationGrace
    ) {
      occupied.push(path);
      initializing = true;
    } else if (reclaim) {
      const current = await ownerState(join(path, 'owner.json'));
      if (
        current.kind !== state.kind ||
        (current.kind === 'owner' &&
          (ownerAlive(current.owner) ||
            state.kind !== 'owner' ||
            current.owner.token !== state.owner.token))
      )
        throw new Error('Resource ownership changed during reclaim.');
      await rm(path, { recursive: true });
    } else {
      occupied.push(path);
    }
    if (path === join(home, 'lock') && occupied.includes(path)) legacy = true;
  }
  if (legacy && occupied.some((path) => path !== join(home, 'lock')))
    throw new Error('Mixed legacy and slot owners; admission is closed.');
  return { owners, ownerSlots, occupied, legacy, initializing };
}
export async function tickets(home: string, prune = false) {
  const queue = join(home, 'queue');
  const files = await readdir(queue).catch((error) => {
    if (errno(error, 'ENOENT')) return [];
    throw error;
  });
  const live: { path: string; owner: ResourceOwner }[] = [];
  for (const name of files.filter((file) => file.endsWith('.json')).sort()) {
    const path = join(queue, name);
    const state = await ownerState(path);
    if (state.kind === 'missing') continue;
    if (state.kind === 'invalid')
      throw new Error('Malformed queue ticket; admission is closed.');
    if (ownerAlive(state.owner)) live.push({ path, owner: state.owner });
    else if (prune) {
      const current = await readOwner(path);
      if (current?.token === state.owner.token && !ownerAlive(current))
        await rm(path, { force: true });
    }
  }
  return live;
}
const ignoredMarkers = new Set<string>();
// An admitted job exports its owner token. A marker counts only while it names
// a live owner inside that owner's process tree, so stale or copied markers
// cannot bypass admission. Without process-tree evidence the marker is not
// trusted and the command queues. Ancestry alone still covers children whose
// environment was filtered (Turbo strict).
export async function nestedOwner(
  home: string,
  env: NodeJS.ProcessEnv = process.env,
  refresh = false
) {
  const state = await occupancy(home);
  const marker = env[admittedMarker] || env.TTR_RESOURCE_OWNER;
  const marked = marker
    ? state.owners.find((owner) => owner.token === marker)
    : undefined;
  if (!state.owners.length && !marker) return undefined;
  const evidence = state.owners.length ? processLineage(refresh) : undefined;
  if (evidence) {
    if (marked && descendsFrom(marked, evidence)) return marked;
    const related = state.owners.find((owner) => descendsFrom(owner, evidence));
    if (related) return related;
  }
  if (marker && !ignoredMarkers.has(marker)) {
    ignoredMarkers.add(marker);
    process.stderr.write(
      evidence || !marked
        ? `[ttr resources] ignoring ${admittedMarker}: it does not belong to a live admitted job in this process tree; queueing normally.\n`
        : `[ttr resources] ignoring ${admittedMarker}: the process tree could not be read (ps failed), so the marker cannot be verified; queueing normally.\n`
    );
  }
  return undefined;
}
export async function releaseSlot(home: string, path: string, token: string) {
  await withAdmission(home, async () => {
    if ((await readOwner(join(path, 'owner.json')))?.token === token)
      await rm(path, { recursive: true });
  });
}
