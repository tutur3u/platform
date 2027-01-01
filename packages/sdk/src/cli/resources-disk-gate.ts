import { statfs } from 'node:fs/promises';
import {
  macCapacity,
  type MacCapacity,
  physicalFloor,
} from './resources-macos-capacity';
import {
  type BandedDisk,
  type DiskLines,
  type DiskZone,
  diskZone,
  rememberZone,
  volumeDevice,
  volumeRanLow,
} from './resources-disk-bands';
import {
  authorizeDiskException,
  diskOverrideAllowed,
} from './resources-disk-override';

// Minimal disk headroom gate used at dequeue, just before a queued job spawns.
// It mirrors Lane ST's storage thresholds (TTR_STORAGE_MIN_FREE, default
// 15 GiB, optional TTR_STORAGE_MIN_FREE_PERCENT, and inode percentage, default 5%) without depending on
// the storage-* modules, and unlike an enqueue-time check it fails closed: a
// volume whose free space cannot be read is never admitted.
const GiB = 1024 ** 3;
const defaultResourceFloor = 50;
const defaultStorageBytes = 15 * GiB;
const defaultInodePercent = 5;
const inodeThreshold = 'TTR_STORAGE_MIN_FREE_INODE_PERCENT';
const units: Record<string, number> = {
  '': 1,
  k: 1024,
  m: 1024 ** 2,
  g: GiB,
  t: 1024 ** 4,
};
function bytes(value: string | undefined, fallback: number) {
  if (value === undefined || value === '') return fallback;
  const match = /^(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?$/iu.exec(value.trim());
  if (!match)
    throw new Error('TTR_STORAGE_MIN_FREE must be a size such as 15g.');
  return Number(match[1]) * units[match[2]!.toLowerCase()]!;
}
function percent(
  value: string | undefined,
  fallback: number,
  name = 'TTR_STORAGE_MIN_FREE_PERCENT'
) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100)
    throw new Error(`${name} must be from 0 to 100.`);
  return number;
}

export function resourceDiskFloorGiB(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.TTR_RESOURCES_MIN_FREE_GIB;
  if (raw === undefined) return defaultResourceFloor;
  const floor = Number(raw);
  if (!raw.trim() || !Number.isFinite(floor) || floor < 0)
    throw new Error(
      'TTR_RESOURCES_MIN_FREE_GIB must be a nonnegative finite number.'
    );
  return floor;
}

export async function resourceDiskEnvironment(
  env: NodeJS.ProcessEnv,
  args = process.argv.slice(2),
  floorGiB = defaultResourceFloor
) {
  const thresholds = [
    ['TTR_RESOURCES_MIN_FREE_GIB', floorGiB, () => resourceDiskFloorGiB(env)],
    [
      'TTR_STORAGE_MIN_FREE',
      defaultStorageBytes,
      () => bytes(env.TTR_STORAGE_MIN_FREE, defaultStorageBytes),
    ],
    [
      inodeThreshold,
      defaultInodePercent,
      () => percent(env[inodeThreshold], defaultInodePercent, inodeThreshold),
    ],
  ] as const;
  const lowered = thresholds.filter(([key, minimum, parse]) => {
    if (env[key] === undefined) return false;
    try {
      return parse() < minimum;
    } catch {
      // Admission retains its own reporting for invalid thresholds.
      return false;
    }
  });
  if (!lowered.length) return env;
  const keys = lowered.map(([key]) => key);
  if (
    await authorizeDiskException([
      ...args,
      `blocked disk thresholds: ${keys.join(', ')}`,
    ])
  )
    return env;
  const safe = { ...env };
  for (const key of keys) delete safe[key];
  return safe;
}

export interface DiskProbe extends MacCapacity {
  freeBytes: number;
  totalBytes: number;
  inodeFreePercent: number | null;
}
export async function probeDisk(path: string): Promise<DiskProbe> {
  const info = await statfs(path);
  const block = Number(info.bsize);
  const freeBytes = Number(info.bavail) * block;
  const totalBytes = Number(info.blocks) * block;
  if (
    !Number.isFinite(freeBytes) ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= 0 ||
    freeBytes < 0
  )
    throw new Error('statfs returned no usable block counts');
  const files = Number(info.files);
  const free = Number(info.ffree);
  if (files > 0 && (!Number.isFinite(free) || free < 0 || free > files))
    throw new Error('statfs returned no usable inode counts');
  return {
    ...(await macCapacity(path, totalBytes)),
    freeBytes,
    totalBytes,
    inodeFreePercent: files > 0 ? (free / files) * 100 : null,
  };
}

// statfs on a hung volume (stale NFS, failing disk) can block indefinitely
// and pin a libuv thread. Bound each probe, and never stack a second probe on
// a path whose previous one is still pending: both count as unknown.
const pending = new Set<string>();
export function probeDiskWithTimeout(
  path: string,
  timeoutMs = 2_000,
  probe: (path: string) => Promise<DiskProbe> = probeDisk
) {
  return boundedProbe(path, timeoutMs, () => probe(path));
}

function boundedProbe<T>(
  path: string,
  timeoutMs: number,
  probe: () => Promise<T>
) {
  if (pending.has(path))
    return Promise.reject(
      Object.assign(new Error('probe pending'), { code: 'EBUSY' })
    );
  pending.add(path);
  const running = probe().finally(() => pending.delete(path));
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error('probe timed out'), { code: 'ETIMEDOUT' })
        ),
      timeoutMs
    );
    timer.unref?.();
  });
  return Promise.race([running, timeout]).finally(() => clearTimeout(timer));
}
const errnoCode = (error: unknown) => {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : '';
  return /^E[A-Z0-9]{1,20}$/u.test(code) ? code : 'EUNKNOWN';
};

// An explicit floor still counts: it can raise the low line of a band, and an
// explicit TTR_STORAGE_RECOVER_FREE replaces the resume line.
function bandLines({ bands }: BandedDisk, env: NodeJS.ProcessEnv): DiskLines {
  const minPercent = percent(env.TTR_STORAGE_MIN_FREE_PERCENT, 0);
  const recover = <T>(read: () => T, fallback: T) => {
    try {
      return read();
    } catch {
      return fallback;
    }
  };
  const resumeBytes = bands.resumeGiB * GiB;
  return {
    low: {
      bytes: Math.max(
        bands.lowGiB * GiB,
        bytes(env.TTR_STORAGE_MIN_FREE, 0),
        env.TTR_RESOURCES_MIN_FREE_GIB === undefined
          ? 0
          : resourceDiskFloorGiB(env) * GiB
      ),
      percent: minPercent,
      inodePercent: percent(
        env[inodeThreshold],
        defaultInodePercent,
        inodeThreshold
      ),
    },
    resume: {
      bytes: recover(
        () => bytes(env.TTR_STORAGE_RECOVER_FREE?.trim(), resumeBytes),
        resumeBytes
      ),
      percent: recover(
        () => percent(env.TTR_STORAGE_RECOVER_FREE_PERCENT?.trim(), minPercent),
        minPercent
      ),
    },
  };
}

async function readZone(
  path: string,
  volume: DiskProbe,
  { bands, home, waiting }: BandedDisk,
  lines: DiskLines,
  remember = true
) {
  const device = await boundedProbe(`device:${path}`, 2_000, () =>
    volumeDevice(path)
  );
  const ranLow = device !== undefined && (await volumeRanLow(home, device));
  const reading = diskZone(volume, bands, lines, ranLow || !!waiting);
  if (remember && device !== undefined)
    await rememberZone(home, device, reading.zone, ranLow);
  return reading;
}

interface DiskReadings {
  availableGiB?: number | null;
  physicalFloorGiB?: number;
}
export type DiskGate = DiskReadings &
  // `gentle` is set between the low and the full line of a host with bands.
  (
    | { admit: true; freeGiB: number | undefined; gentle?: string }
    | {
        admit: false;
        unknown: boolean;
        reason: string;
        freeGiB?: number;
        resumeGiB?: number;
      }
  );
export async function diskGate(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
  probe: (path: string) => Promise<DiskProbe> = (path) =>
    probeDiskWithTimeout(path),
  banded?: BandedDisk
): Promise<DiskGate> {
  if (await diskOverrideAllowed(env))
    return { admit: true, freeGiB: undefined };
  env = await resourceDiskEnvironment(env, undefined, banded?.bands.lowGiB);
  let minBytes: number;
  let minPercent: number;
  let minInodePercent: number;
  let lines: DiskLines | undefined;
  try {
    if (banded) lines = bandLines(banded, env);
    minBytes = Math.max(
      bytes(env.TTR_STORAGE_MIN_FREE, defaultStorageBytes),
      resourceDiskFloorGiB(env) * GiB
    );
    minPercent = percent(env.TTR_STORAGE_MIN_FREE_PERCENT, 0);
    minInodePercent = percent(
      env[inodeThreshold],
      defaultInodePercent,
      inodeThreshold
    );
  } catch (error) {
    // Our own fixed messages; they name only the variable, never its value.
    return {
      admit: false,
      unknown: true,
      reason: error instanceof Error ? error.message : 'invalid disk floor',
    };
  }
  // Block reasons reach queue status and logs, so they never include the
  // working path or raw filesystem error text.
  let volume: DiskProbe;
  let reading: ReturnType<typeof diskZone> | undefined;
  try {
    volume = await probe(path);
    if (banded && lines) reading = await readZone(path, volume, banded, lines);
  } catch (error) {
    return {
      admit: false,
      unknown: true,
      reason: `free disk on the job volume is unknown (${errnoCode(error)}), so the job does not start`,
    };
  }
  const freeGiB = volume.freeBytes / GiB;
  let readings: DiskReadings = {};
  if (volume.importantBytes !== undefined) {
    let physical: number;
    try {
      physical = physicalFloor(env);
    } catch (error) {
      return { admit: false, unknown: true, reason: String(error) };
    }
    readings = {
      availableGiB:
        volume.importantBytes === null ? null : volume.importantBytes / GiB,
      physicalFloorGiB: physical / GiB,
    };
    if (volume.freeBytes < physical)
      return {
        ...readings,
        admit: false,
        unknown: false,
        freeGiB,
        reason: `${freeGiB.toFixed(1)} GiB physically free, need ${physical / GiB} GiB`,
      };
    // Explicit bands remain physical. Never credit purgeable storage toward
    // a storage byte, percentage or inode threshold.
    if (!reading && volume.importantBytes !== null) {
      const floor = resourceDiskFloorGiB(env);
      if (volume.importantBytes < floor * GiB)
        return {
          ...readings,
          admit: false,
          unknown: false,
          freeGiB,
          reason: `${(volume.importantBytes / GiB).toFixed(1)} GiB available on macOS, need ${floor} GiB`,
        };
      minBytes = bytes(env.TTR_STORAGE_MIN_FREE, defaultStorageBytes);
    }
  }
  if (reading) {
    return reading.zone === 'wait'
      ? {
          ...readings,
          admit: false,
          unknown: false,
          reason: reading.reason,
          freeGiB: reading.freeGiB,
          resumeGiB: reading.resumeGiB,
        }
      : {
          ...readings,
          admit: true,
          freeGiB: reading.freeGiB,
          ...(reading.zone === 'gentle' ? { gentle: reading.reason } : {}),
        };
  }
  const freePercent = (volume.freeBytes / volume.totalBytes) * 100;
  if (volume.freeBytes < minBytes || freePercent < minPercent)
    return {
      ...readings,
      admit: false,
      ...(volume.importantBytes !== undefined ? { freeGiB } : {}),
      unknown: false,
      reason: `${freeGiB.toFixed(1)} GiB (${freePercent.toFixed(1)}%) free on the job volume is below ${(minBytes / GiB).toFixed(1)} GiB / ${minPercent}%; run ttr storage suggest`,
    };
  if (
    volume.inodeFreePercent !== null &&
    volume.inodeFreePercent < minInodePercent
  )
    return {
      ...readings,
      admit: false,
      ...(volume.importantBytes !== undefined ? { freeGiB } : {}),
      unknown: false,
      reason: `${volume.inodeFreePercent.toFixed(1)}% free inodes on the job volume is below ${minInodePercent}%; run ttr storage suggest`,
    };
  return { ...readings, admit: true, freeGiB };
}

/** Read-only: status never changes which volumes count as low. */
async function bandedDiskStatus(
  path: string,
  env: NodeJS.ProcessEnv,
  banded: BandedDisk,
  probe: (path: string) => Promise<DiskProbe>
): Promise<
  {
    floorGiB: number | null;
    admit: boolean;
    unknown?: boolean;
    reason?: string;
    freeGiB?: number;
    resumeGiB?: number;
    zone?: DiskZone;
  } & DiskReadings
> {
  let lines: DiskLines;
  try {
    lines = bandLines(banded, env);
  } catch (error) {
    return {
      floorGiB: null,
      admit: false,
      unknown: true,
      reason:
        error instanceof Error
          ? error.message
          : 'Invalid admission disk floor.',
    };
  }
  const floorGiB = lines.low.bytes / GiB;
  try {
    const volume = await probe(path);
    const physical =
      volume.importantBytes === undefined ? undefined : physicalFloor(env);
    const readings =
      physical === undefined
        ? {}
        : {
            availableGiB:
              volume.importantBytes == null
                ? null
                : volume.importantBytes / GiB,
            physicalFloorGiB: physical / GiB,
          };
    if (physical !== undefined && volume.freeBytes < physical)
      return {
        ...readings,
        floorGiB,
        admit: false,
        freeGiB: volume.freeBytes / GiB,
        reason: `need ${physical / GiB} GiB physically free`,
      };
    const { zone, freeGiB, resumeGiB, reason } = await readZone(
      path,
      volume,
      banded,
      lines,
      false
    );
    return {
      ...readings,
      floorGiB,
      admit: zone !== 'wait',
      freeGiB,
      resumeGiB,
      reason,
      zone,
    };
  } catch (error) {
    return {
      floorGiB,
      admit: false,
      unknown: true,
      reason: `free disk on the job volume is unknown (${errnoCode(error)})`,
    };
  }
}

export async function resourceDiskStatus(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
  banded?: BandedDisk,
  probe: (path: string) => Promise<DiskProbe> = (path) =>
    probeDiskWithTimeout(path)
) {
  env = await resourceDiskEnvironment(
    { ...env, TTR_RESOURCES_IGNORE_DISK: undefined },
    undefined,
    banded?.bands.lowGiB
  );
  if (banded) return bandedDiskStatus(path, env, banded, probe);
  let floorGiB: number;
  try {
    floorGiB = resourceDiskFloorGiB(env);
  } catch (error) {
    return {
      floorGiB: null,
      admit: false,
      unknown: true,
      reason:
        error instanceof Error
          ? error.message
          : 'Invalid admission disk floor.',
    };
  }
  return {
    floorGiB,
    ...(await diskGate(path, env, probe)),
  };
}
