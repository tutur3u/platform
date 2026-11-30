import 'server-only';
import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';
import {
  aggregateProductionStatus,
  type ProductionStatusSnapshot,
} from './aggregate';
import { PRODUCTION_PROJECTS } from './projects';

/** One snapshot serves every viewer of this isolate for a minute. */
const SNAPSHOT_TTL_MS = 60_000;

let cached: { at: number; snapshot: ProductionStatusSnapshot } | null = null;
let inflight: Promise<ProductionStatusSnapshot> | null = null;

function selfBuild() {
  const info = getPlatformReleaseInfo('infrastructure');
  return {
    sha: info.commitHash,
    builtAt: info.builtAt,
    version: info.version,
  };
}

/**
 * The production status snapshot, at most one minute old. Concurrent viewers
 * share one in-flight aggregation, so a burst of page loads costs one round
 * of probes and GitHub reads. GITHUB_TOKEN is optional: without it the
 * public API answers at the anonymous rate.
 */
export async function getProductionStatus(): Promise<ProductionStatusSnapshot> {
  const now = Date.now();
  if (cached && now - cached.at < SNAPSHOT_TTL_MS) return cached.snapshot;
  if (inflight) return inflight;

  let timedOut = false;
  inflight = aggregateProductionStatus({
    fetcher: (url, init) => fetch(url, init),
    now: new Date(now),
    projects: PRODUCTION_PROJECTS,
    githubToken: process.env.GITHUB_TOKEN ?? null,
    selfBuild,
    onTimeout: () => {
      timedOut = true;
    },
  })
    .then((snapshot) => {
      if (!timedOut) cached = { at: Date.now(), snapshot };
      return snapshot;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
