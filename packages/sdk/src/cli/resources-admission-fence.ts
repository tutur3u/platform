import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { assertBudgetLaunchers } from './resources-compatibility';
import {
  errno,
  processAlive,
  processIsZombie,
  processStartIdentity,
  processStartIdentityFormat,
} from './resources-process';

export const slotReleaseAdmissionTimeoutMs = 5_000;
export const unidentifiedFenceWarnMs = 2_000;

export interface StaleSlot {
  slot: string;
  kind: 'dead-owner' | 'stale-initializing';
  pid: number | null;
  childPid: number | null;
  tool: string | null;
  command: string | null;
  cwd: string | null;
}

export interface AdmissionIssue {
  kind:
    | 'malformed-owner'
    | 'interrupted-rollout'
    | 'unidentified-reclaim-fence';
  path: string;
  message: string;
}

const reclaimOwnerSchema = z.object({
  pid: z.number().int().positive().max(2147483647),
  processStart: z.string().regex(processStartIdentityFormat).nullable(),
  lockedAt: z.iso.datetime(),
  token: z.uuid(),
});

const admissionOwnerProbeSchema = z.object({
  pid: z.number().int().positive(),
  tool: z.string(),
});

type ReclaimOwner = z.infer<typeof reclaimOwnerSchema>;
type FenceState =
  | { kind: 'missing' }
  | { kind: 'unknown' }
  | { kind: 'owned'; owner: ReclaimOwner };

export const exclusiveCreateFlags =
  constants.O_CREAT |
  constants.O_EXCL |
  constants.O_WRONLY |
  constants.O_NOFOLLOW;

async function createExclusiveFile(filePath: string, content: string) {
  const handle = await open(filePath, exclusiveCreateFlags, 0o600);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function readFence(file: string): Promise<FenceState> {
  try {
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
      0o600
    );
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 1024) return { kind: 'unknown' };
      const record = reclaimOwnerSchema.safeParse(
        JSON.parse(await handle.readFile('utf8'))
      );
      return record.success
        ? { kind: 'owned', owner: record.data }
        : { kind: 'unknown' };
    } finally {
      await handle.close();
    }
  } catch (error) {
    return errno(error, 'ENOENT') ? { kind: 'missing' } : { kind: 'unknown' };
  }
}

let selfStart: string | undefined;
function ownerDied(owner: ReclaimOwner) {
  if (!processAlive(owner.pid)) return true;
  if (processIsZombie(owner.pid)) return true;
  if (owner.processStart === null) return false;
  const current =
    owner.pid === process.pid
      ? (selfStart ??= processStartIdentity(process.pid))
      : processStartIdentity(owner.pid);
  return current !== undefined && current !== owner.processStart;
}

// Publish a complete owner record in one filesystem operation. Each dead owner
// has exactly one successor pathname, so two observers cannot both claim it.
// Keep predecessor records until the whole directory is retired.
export async function acquireReclaimFence(
  directory: string,
  allowTakeover: boolean
): Promise<(() => Promise<void>) | undefined> {
  const first = join(directory, 'reclaim');
  let target = first;
  if (allowTakeover) {
    const seen = new Set<string>();
    let previous: ReclaimOwner | undefined;
    for (;;) {
      const state = await readFence(target);
      if (state.kind === 'unknown') return undefined;
      if (state.kind === 'missing') {
        if (previous && !ownerDied(previous)) return undefined;
        break;
      }
      previous = state.owner;
      if (seen.has(previous.token)) return undefined;
      seen.add(previous.token);
      target = `${first}.${previous.token}`;
    }
  }

  // A missing probe cannot establish PID reuse, but an absent PID still
  // proves the holder exited. Preserve admission on hosts without the probe.
  const processStart =
    (selfStart ??= processStartIdentity(process.pid)) ?? null;
  const token = randomUUID();
  const record: ReclaimOwner = {
    pid: process.pid,
    processStart,
    lockedAt: new Date().toISOString(),
    token,
  };
  const stageDir = await mkdtemp(join(dirname(directory), '.reclaim-stage-'));
  const staged = join(stageDir, `${token}.fence`);
  try {
    await createExclusiveFile(staged, JSON.stringify(record));
    await link(staged, target);
  } catch (error) {
    if (errno(error, 'EEXIST') || errno(error, 'ENOENT')) return undefined;
    throw error;
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }

  return async () => {
    const current = await readFence(target);
    if (current.kind === 'owned' && current.owner.token === token)
      await rm(target, { force: true });
  };
}

export async function retireAdmission(directory: string) {
  // Keep the owner and every fence in place until the directory name is free.
  // Recursive deletion in place would expose a gap before the final rmdir.
  const retired = `${directory}.${randomUUID()}.retired`;
  await rename(directory, retired);
  await rm(retired, { recursive: true });
}

export async function retireSlot(home: string, path: string) {
  // Move the slot out of slots/ atomically before deleting so concurrent
  // observers never see a half-removed directory or an unknown slot name.
  const retired = join(home, `slot-release.${randomUUID()}.retired`);
  try {
    await rename(path, retired);
  } catch (error) {
    if (errno(error, 'ENOENT')) return;
    throw error;
  }
  await rm(retired, { recursive: true, force: true });
}

// Legacy schedulers reject unknown slot names, even after all owners drain.
// Keep this marker across config changes; downgrades require an idle migration.
export const budgetFence = 'budget-v3';
async function validBudgetFence(path: string) {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
      0o600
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
export async function publishBudgetFence(home: string) {
  // The admission lock is held: no live publisher can own one of these stages.
  for (const name of await readdir(home)) {
    if (/^budget-fence\./u.test(name))
      await rm(join(home, name), { recursive: true, force: true });
  }
  const slots = join(home, 'slots');
  const target = join(slots, budgetFence);
  if (await validBudgetFence(target)) return;
  await assertBudgetLaunchers(home);
  await mkdir(slots, { recursive: true, mode: 0o700 });
  const stageDir = await mkdtemp(join(home, 'budget-fence.'));
  const staged = join(stageDir, 'fence');
  try {
    await createExclusiveFile(staged, '3\n');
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
    await rm(stageDir, { recursive: true, force: true });
  }
}

// Read-only diagnostic for a wedged admission mutex. Never mutates state.
export async function inspectAdmissionState(
  home: string,
  initializationGraceMs = 30_000
): Promise<AdmissionIssue | undefined> {
  const directoryPath = join(home, 'admission');
  let directory: Awaited<ReturnType<typeof open>> | undefined;
  try {
    directory = await open(
      directoryPath,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      0o700
    );
    const info = await directory.stat();
    const ownerPath = join(directoryPath, 'owner.json');
    let ownerHandle: Awaited<ReturnType<typeof open>> | undefined;
    let ownerDeadOrStale = false;
    try {
      ownerHandle = await open(
        ownerPath,
        constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
        0o600
      );
      const ownerStat = await ownerHandle.stat();
      if (!ownerStat.isFile()) {
        return {
          kind: 'malformed-owner',
          path: ownerPath,
          message: `Admission mutex has a malformed owner record at ${ownerPath}; admission is closed.`,
        };
      }
      const parsed = admissionOwnerProbeSchema.safeParse(
        JSON.parse(await ownerHandle.readFile('utf8'))
      );
      if (!parsed.success) {
        return {
          kind: 'malformed-owner',
          path: ownerPath,
          message: `Admission mutex has a malformed owner record at ${ownerPath}; admission is closed.`,
        };
      }
      if (processAlive(parsed.data.pid) && !processIsZombie(parsed.data.pid))
        return undefined;
      if (parsed.data.tool === 'rollout') {
        const mutated = await lstat(join(directoryPath, 'mutation.json'))
          .then(() => true)
          .catch(() => false);
        if (mutated) {
          return {
            kind: 'interrupted-rollout',
            path: join(directoryPath, 'mutation.json'),
            message:
              'Interrupted SDK rollout holds the admission mutex (mutation.json); run its backed-up rollback.sh before admitting work.',
          };
        }
      }
      ownerDeadOrStale = true;
    } catch (error) {
      if (errno(error, 'ENOENT')) {
        ownerDeadOrStale = Date.now() - info.mtimeMs > initializationGraceMs;
      } else {
        return {
          kind: 'malformed-owner',
          path: ownerPath,
          message: `Admission mutex has an unreadable or malformed owner record at ${ownerPath}; admission is closed.`,
        };
      }
    } finally {
      await ownerHandle?.close();
    }
    if (!ownerDeadOrStale) return undefined;

    const first = join(directoryPath, 'reclaim');
    let target = first;
    const seen = new Set<string>();
    for (;;) {
      const state = await readFence(target);
      if (state.kind === 'unknown') {
        return {
          kind: 'unidentified-reclaim-fence',
          path: target,
          message: `Admission mutex is blocked by an unidentified or legacy reclaim fence at ${target}. After verifying no broker or rollout process is active, inspect and remove the stale admission directory.`,
        };
      }
      if (state.kind === 'missing') return undefined;
      if (seen.has(state.owner.token)) {
        return {
          kind: 'unidentified-reclaim-fence',
          path: target,
          message: `Admission mutex reclaim fence chain contains a cycle at ${target}. After verifying no broker or rollout process is active, inspect and remove the stale admission directory.`,
        };
      }
      seen.add(state.owner.token);
      target = `${first}.${state.owner.token}`;
    }
  } catch (error) {
    if (errno(error, 'ENOENT') || errno(error, 'ENOTDIR')) return undefined;
    return undefined;
  } finally {
    await directory?.close();
  }
}
