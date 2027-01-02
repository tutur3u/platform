import type { BandedDisk } from './resources-disk-bands';
import {
  diskGate,
  resourceDiskEnvironment,
  resourceDiskFloorGiB,
} from './resources-disk-gate';
import {
  authorizeDiskException,
  diskOverrideAllowed,
  diskRecovery,
} from './resources-disk-override';
import { macCapacity, type MacCapacity } from './resources-macos-capacity';
import type { AutoReclaimOutcome } from './storage-auto-reclaim';
import {
  formatBytes,
  probeVolume,
  type StoragePressure,
  storagePressure,
  type VolumeProbe,
} from './storage-headroom';
import type { Hold } from './storage-holds';
import {
  hostId,
  hysteresisThresholds,
  recordVolumeState,
  storageHome,
  volumeRecoveryThresholds,
} from './storage-hysteresis';
import type { StorageAction } from './storage-suggest';

export interface DiskAdmission {
  pressure: StoragePressure | 'unknown';
  refuse: boolean;
  message: string | null;
  /** Low disk on a host with bands: the job is accepted and waits. */
  waits?: string;
}

/**
 * Admission on a host with disk bands. Low disk never refuses a job here: the
 * queue makes it wait. Nothing is reclaimed automatically. Only a volume that
 * cannot be read is still refused.
 */
export async function bandedDiskAdmission(
  cwd: string,
  env: NodeJS.ProcessEnv,
  banded: BandedDisk,
  probe?: Parameters<typeof diskGate>[2]
): Promise<DiskAdmission> {
  const gate = await diskGate(cwd, env, probe, banded);
  if (gate.admit) return { pressure: 'ok', refuse: false, message: null };
  if (gate.unknown)
    return {
      pressure: 'unknown',
      refuse: true,
      message: `refusing a heavy command: ${gate.reason}. Check the path and run ttr storage status, then run the command again.`,
    };
  return {
    pressure: 'critical',
    refuse: false,
    message: null,
    waits: gate.reason,
  };
}

type Reclaimer = (input: {
  cwd: string;
  env: NodeJS.ProcessEnv;
  thresholds: ReturnType<typeof hysteresisThresholds>;
}) => Promise<AutoReclaimOutcome>;

const realReclaim: Reclaimer = async ({ cwd, env, thresholds }) =>
  (await import('./storage-auto-reclaim.js')).autoReclaim({
    trigger: 'admission',
    volumePath: cwd,
    thresholds,
    env,
  });

const realHolds = async (env: NodeJS.ProcessEnv) => {
  const { holdsDirs, readHolds } = await import('./storage-holds.js');
  return readHolds(holdsDirs(env));
};

/**
 * Heavy commands are refused while the volume holding their working directory
 * is `low`: it entered that state below the larger of the admission floor
 * and TTR_STORAGE_MIN_FREE, or an explicit percentage/inode floor. Recovery
 * never falls below admission. On entering or staying
 * low, automatic reclaim runs under this storage authority's cleanup lease;
 * if it cannot recover the volume, the command is refused with the owners of
 * what is left and the resume condition. Alerts print once per storage
 * authority, volume and level. A failed probe is UNKNOWN: it never triggers
 * reclaim and is refused unless an override is authorized by operator policy.
 */
export async function diskAdmission({
  cwd,
  env = process.env,
  probe = async (path) => {
    const physical = await probeVolume(path);
    return { ...physical, ...(await macCapacity(path, physical.totalBytes)) };
  },
  suggestions = async () =>
    (await import('./storage.js')).readSuggestionCache(storageHome(env)),
  reclaim = realReclaim,
  holds = realHolds,
}: {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  probe?: (path: string) => Promise<VolumeProbe & MacCapacity>;
  suggestions?: () => Promise<StorageAction[] | null>;
  reclaim?: Reclaimer;
  holds?: (env: NodeJS.ProcessEnv) => Promise<Hold[]>;
}): Promise<DiskAdmission> {
  if (await diskOverrideAllowed(env))
    return { pressure: 'unknown', refuse: false, message: null };
  env = await resourceDiskEnvironment(env);
  let volume: VolumeProbe & MacCapacity;
  try {
    volume = await probe(cwd);
  } catch (error) {
    return {
      pressure: 'unknown',
      refuse: true,
      message: [
        `refusing a heavy command: disk headroom is UNKNOWN for the volume holding ${cwd} (${error instanceof Error ? error.message : String(error)}).`,
        'Check the path and run ttr storage status; once it reports the volume, re-run the command.',
        diskRecovery,
      ].join('\n'),
    };
  }
  let floor: number;
  try {
    floor = resourceDiskFloorGiB(env);
  } catch (error) {
    return {
      pressure: 'unknown',
      refuse: true,
      message:
        error instanceof Error
          ? error.message
          : 'Invalid admission disk floor.',
    };
  }
  const thresholds = hysteresisThresholds({
    ...env,
    TTR_STORAGE_MIN_FREE_PERCENT: env.TTR_STORAGE_MIN_FREE_PERCENT ?? '0',
  });
  // Do not feed reclaimable bytes into storage accounting or auto-reclaim.
  // A previous physical 50 GiB refusal must not latch this job behind the
  // legacy 100 GiB recovery line. Explicit recovery limits still apply.
  if (
    volume.importantBytes !== undefined &&
    (volume.importantBytes !== null ||
      env.TTR_RESOURCES_WRITE_GIB !== undefined)
  ) {
    const initial = volume;
    const decision = await diskGate(cwd, env, async () => initial);
    if (volume.importantBytes !== null) {
      if (!env.TTR_STORAGE_RECOVER_FREE?.trim())
        thresholds.recover.minFreeBytes = thresholds.low.minFreeBytes;
      const state = recordVolumeState(volume, thresholds, {
        home: storageHome(env),
        host: hostId(env),
      });
      if (state.state === 'low')
        return {
          pressure: 'critical',
          refuse: true,
          message: state.reasons.join('; '),
        };
      if (decision.admit)
        return {
          pressure: storagePressure(volume, thresholds.low).pressure,
          refuse: false,
          message: null,
        };
    }
    if (!decision.admit)
      return {
        pressure: decision.unknown ? 'unknown' : 'critical',
        refuse: true,
        message: decision.reason,
      };
  }
  thresholds.low.minFreeBytes = Math.max(
    thresholds.low.minFreeBytes,
    floor * 1024 ** 3
  );
  const explicitRecovery = (name: string) =>
    Boolean(env[name]?.trim()) &&
    !thresholds.warnings.some((warning) => warning.startsWith(`${name}:`));
  const byteOverride = explicitRecovery('TTR_STORAGE_RECOVER_FREE');
  const percentOverride = explicitRecovery('TTR_STORAGE_RECOVER_FREE_PERCENT');
  thresholds.recover.minFreeBytes = Math.max(
    thresholds.recover.minFreeBytes,
    thresholds.low.minFreeBytes + 1024 ** 3,
    byteOverride ? 0 : (floor + 10) * 1024 ** 3,
    byteOverride || percentOverride ? 0 : 2 * thresholds.low.minFreeBytes
  );
  Object.assign(
    thresholds.recover,
    volumeRecoveryThresholds(volume, thresholds.recover)
  );
  const home = storageHome(env);
  const host = hostId(env);
  const record = (probed: VolumeProbe) =>
    recordVolumeState(probed, thresholds, { home, host });
  let state = record(volume);
  const summary = (probed: VolumeProbe, reasons: string[]) =>
    `${formatBytes(probed.freeBytes)} free (${probed.freePercent.toFixed(1)}%) on the volume holding ${cwd}${reasons.length ? `: ${reasons.join('; ')}` : ''}`;
  const pressureOf = (probed: VolumeProbe) =>
    storagePressure(probed, thresholds.low).pressure;

  if (state.state === 'ok') {
    const pressure = pressureOf(volume);
    if (!state.alert) return { pressure, refuse: false, message: null };
    return {
      pressure,
      refuse: false,
      message:
        state.level === 'warn'
          ? `disk is low, ${summary(volume, storagePressure(volume, thresholds.low).reasons)}. Run ttr storage suggest.`
          : `disk recovered on ${host}: ${summary(volume, [])}.`,
    };
  }

  const outcome = await reclaim({ cwd, env, thresholds }).catch(
    (error: unknown): AutoReclaimOutcome => ({
      result: null,
      note: `reclaim failed to start: ${error instanceof Error ? error.message : String(error)}`,
    })
  );
  const after = outcome.result?.after;
  if (after && after !== volume) {
    volume = after;
    state = record(after);
    if (state.state === 'ok')
      return {
        pressure: pressureOf(after),
        refuse: false,
        message: `disk recovered on ${host} by automatic reclaim (freed ${formatBytes(outcome.result?.freedBytes)}): ${summary(after, [])}.`,
      };
  }
  const [cached, held] = await Promise.all([
    suggestions().catch(() => null),
    holds(env).catch(() => null),
  ]);
  const { blockerReport } = await import('./storage-reclaim-report.js');
  return {
    pressure: 'critical',
    refuse: true,
    message: blockerReport({
      host,
      cwd,
      volume,
      recover: thresholds.recover,
      reasons: state.reasons,
      result: outcome.result,
      note: outcome.note,
      suggestions: cached,
      holds: held,
    }),
  };
}

export async function bypassDiskBlocked(
  cwd: string,
  env: NodeJS.ProcessEnv,
  args: string[],
  banded?: { disk: BandedDisk; heavy: boolean }
) {
  let disk = banded
    ? await bandedDiskAdmission(cwd, env, banded.disk)
    : await diskAdmission({ cwd, env });
  // A bypass leaves the queue, so it has no place to wait.
  if (disk.waits && banded?.heavy)
    disk = {
      ...disk,
      refuse: true,
      message: `${disk.waits}. TTR_RESOURCES_BYPASS=1 skips the queue, so this heavy command cannot wait; run it without the bypass.`,
    };
  if (
    disk.refuse &&
    (await authorizeDiskException([
      ...args,
      'TTR_RESOURCES_BYPASS disk exception',
    ]))
  )
    return false;
  if (disk.message) process.stderr.write(`[ttr resources] ${disk.message}\n`);
  return disk.refuse;
}
