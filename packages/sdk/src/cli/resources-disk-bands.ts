import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

// Optional per-host disk levels (`diskBands` in config.json). Without them a
// host keeps the fixed admission floor. With them low disk slows heavy jobs
// down instead of refusing them:
// - at or above fullGiB: normal admission;
// - between lowGiB and fullGiB: one heavy job at a time, at low priority;
// - below lowGiB: heavy jobs wait and start again at resumeGiB.
// Nothing here stops a running job or deletes anything.
export const diskBandsSchema = z.object({
  fullGiB: z.number().positive(),
  lowGiB: z.number().positive(),
  resumeGiB: z.number().positive(),
  maxWaitMinutes: z.number().positive(),
});
export type DiskBands = z.infer<typeof diskBandsSchema>;
/** Bands plus the resources home that remembers which volumes ran low. */
export interface BandedDisk {
  bands: DiskBands;
  home: string;
  waiting?: boolean;
}

export const defaultDiskBands: DiskBands = {
  fullGiB: 35,
  lowGiB: 15,
  resumeGiB: 18,
  maxWaitMinutes: 240,
};
/** The low line may be raised, never set below this. */
export const minimumLowGiB = 15;
const maximumGiB = 100_000;
const maximumWaitMinutes = 7 * 24 * 60;

const GiB = 1024 ** 3;
const gib = (value: number) => `${value.toFixed(1)} GiB`;

/**
 * Fills defaults and clamps unsafe numbers with a warning, like the other
 * numeric settings: one bad value must not switch admission off. Values that
 * are not numbers return undefined, which the caller reports.
 */
export function normalizeDiskBands(
  raw: unknown,
  warn: (message: string) => void
): DiskBands | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const parsed = diskBandsSchema.partial().safeParse(raw);
  if (!parsed.success) return undefined;
  const bands = { ...defaultDiskBands, ...parsed.data };
  const clamp = (field: keyof DiskBands, min: number, max: number) => {
    const value = Math.min(max, Math.max(min, bands[field]));
    if (value === bands[field]) return;
    // A default that follows a raised low line is no mistake.
    if (parsed.data[field] !== undefined)
      warn(`diskBands.${field} must be from ${min} to ${max}; using ${value}.`);
    bands[field] = value;
  };
  clamp('lowGiB', minimumLowGiB, maximumGiB - 1);
  clamp('resumeGiB', bands.lowGiB + 1, maximumGiB);
  clamp('fullGiB', bands.resumeGiB, maximumGiB);
  clamp('maxWaitMinutes', 1, maximumWaitMinutes);
  return bands;
}

export type DiskZone = 'full' | 'gentle' | 'wait';

export interface DiskLines {
  /** Below any of these a heavy job waits. */
  low: { bytes: number; percent: number; inodePercent: number };
  /** After a wait, both must be reached again. */
  resume: { bytes: number; percent: number };
}

export interface ZoneReading {
  zone: DiskZone;
  freeGiB: number;
  resumeGiB: number;
  reason: string;
}

/** Pure decision; `ranLow` keeps a volume waiting until the resume line. */
export function diskZone(
  volume: {
    freeBytes: number;
    totalBytes: number;
    inodeFreePercent: number | null;
  },
  bands: DiskBands,
  lines: DiskLines,
  ranLow: boolean
): ZoneReading {
  const freeGiB = volume.freeBytes / GiB;
  const freePercent = (volume.freeBytes / volume.totalBytes) * 100;
  const resumeBytes = Math.max(
    lines.resume.bytes,
    lines.low.bytes + GiB,
    (Math.max(lines.resume.percent, lines.low.percent) / 100) *
      volume.totalBytes
  );
  const resumeGiB = resumeBytes / GiB;
  const reading = { freeGiB, resumeGiB };
  const free = `${gib(freeGiB)} free on the job volume`;
  if (
    volume.inodeFreePercent !== null &&
    volume.inodeFreePercent < lines.low.inodePercent
  )
    return {
      ...reading,
      zone: 'wait',
      reason: `${volume.inodeFreePercent.toFixed(1)}% free inodes on the job volume is below ${lines.low.inodePercent}%`,
    };
  if (
    volume.freeBytes < lines.low.bytes ||
    freePercent < lines.low.percent ||
    (ranLow && volume.freeBytes < resumeBytes)
  )
    return {
      ...reading,
      zone: 'wait',
      reason: `${free}; heavy jobs start again at ${gib(resumeGiB)}`,
    };
  if (freeGiB < bands.fullGiB)
    return {
      ...reading,
      zone: 'gentle',
      reason: `${free}, below ${gib(bands.fullGiB)}: one heavy job at a time, at low priority`,
    };
  return { ...reading, zone: 'full', reason: free };
}

// One marker per volume that ran low, so every process of this user agrees
// and a volume near the line does not flap. Admission writes it; status only
// reads it.
const markerPath = (home: string, device: number) =>
  join(home, 'disk', `low-${device}`);
export async function volumeRanLow(home: string, device: number) {
  return readFile(markerPath(home, device), 'utf8').then(
    () => true,
    () => false
  );
}
export async function rememberZone(
  home: string,
  device: number,
  zone: DiskZone,
  ranLow: boolean
) {
  const path = markerPath(home, device);
  try {
    if (zone === 'wait' && !ranLow) {
      await mkdir(join(home, 'disk'), { recursive: true, mode: 0o700 });
      await writeFile(path, `${new Date().toISOString()}\n`, { mode: 0o600 });
    } else if (zone !== 'wait' && ranLow) await rm(path, { force: true });
  } catch {
    // Without the marker only the low line itself holds jobs back.
  }
}
export const volumeDevice = async (path: string) => (await stat(path)).dev;

/** Interval between disk checks of a waiting job. */
export const diskWaitPoll = { ms: 30_000, reminderMs: 10 * 60_000 };

export const diskWaitSchema = z.object({
  since: z.string(),
  until: z.string(),
  checkedAt: z.string(),
  reason: z.string(),
  freeGiB: z.number().optional(),
  resumeGiB: z.number().optional(),
});
export type DiskWait = z.infer<typeof diskWaitSchema>;

/** The next wait record, or undefined once the maximum wait has passed. */
export function nextDiskWait(
  previous: DiskWait | undefined,
  gate: { reason: string; freeGiB?: number; resumeGiB?: number },
  bands: DiskBands | undefined,
  now = Date.now()
): DiskWait | undefined {
  const since = previous?.since ?? new Date(now).toISOString();
  // The original deadline survives changes to the machine's disk policy.
  const until = previous
    ? Date.parse(previous.until)
    : now + (bands?.maxWaitMinutes ?? 0) * 60_000;
  if (now >= until) return undefined;
  return {
    since,
    until: new Date(until).toISOString(),
    checkedAt: new Date(now).toISOString(),
    reason: gate.reason,
    ...(gate.freeGiB === undefined ? {} : { freeGiB: gate.freeGiB }),
    ...(gate.resumeGiB === undefined ? {} : { resumeGiB: gate.resumeGiB }),
  };
}

export const localTime = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE').slice(0, 16);

/** Names one registered host with room. It never moves the job. */
export async function hostWithRoom(
  home: string,
  command: string,
  args: string[]
) {
  const { hostDiskFloor, readHostRegistry } =
    await import('./resources-hosts-config.js');
  const registry = await readHostRegistry(home);
  if (!registry?.hosts.some((host) => host.kind === 'runner')) return undefined;
  const { hostsRequirements } =
    await import('./resources-hosts-requirements.js');
  const requires = hostsRequirements(command, args, []);
  const { probeAutomaticHosts } = await import('./resources-hosts-probe.js');
  const probes = await probeAutomaticHosts(registry);
  return registry.hosts.find((host) => {
    const probe = probes[host.id];
    return (
      host.kind === 'runner' &&
      host.slots.heavy > 0 &&
      requires.every((need) => host.capabilities?.includes(need)) &&
      probe?.healthy &&
      probe.sample.waiting === 0 &&
      probe.sample.occupied < probe.sample.effectiveLanes &&
      probe.sample.diskFreeGiB >= hostDiskFloor(host)
    );
  })?.id;
}
