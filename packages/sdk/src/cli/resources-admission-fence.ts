import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  errno,
  processAlive,
  processStartIdentity,
  processStartIdentityFormat,
} from './resources-process';

const reclaimOwnerSchema = z.object({
  pid: z.number().int().positive().max(2147483647),
  processStart: z.string().regex(processStartIdentityFormat).nullable(),
  lockedAt: z.iso.datetime(),
  token: z.uuid(),
});

type ReclaimOwner = z.infer<typeof reclaimOwnerSchema>;
type FenceState =
  | { kind: 'missing' }
  | { kind: 'unknown' }
  | { kind: 'owned'; owner: ReclaimOwner };

async function readFence(file: string): Promise<FenceState> {
  try {
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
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
  const staged = `${directory}.${token}.fence`;
  const record: ReclaimOwner = {
    pid: process.pid,
    processStart,
    lockedAt: new Date().toISOString(),
    token,
  };
  await writeFile(staged, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
  try {
    await link(staged, target);
  } catch (error) {
    if (errno(error, 'EEXIST') || errno(error, 'ENOENT')) return undefined;
    throw error;
  } finally {
    await rm(staged, { force: true });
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
