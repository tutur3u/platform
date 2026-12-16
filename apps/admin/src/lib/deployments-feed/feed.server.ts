import 'server-only';
import type {
  DeploymentFeed,
  DeploymentRunGates,
} from '@tuturuuu/internal-api/infrastructure';
import {
  createCoordinatorClient,
  readCoordinatorConfig,
} from '@/lib/infrastructure/deploy-coordinator';
import { createCloudflareReader, readCloudflareConfig } from './cloudflare';
import { buildDeploymentFeed } from './feed';
import { createGitHubReader } from './github';
import type { CommitFacts } from './model';

/** One snapshot serves every viewer of this isolate for a minute. */
const SNAPSHOT_TTL_MS = 60_000;
/** Gates of a finished run never change; running ones refresh quickly. */
const GATES_TTL_MS = 30_000;
const MAX_CACHED_GATES = 200;

let cached: { at: number; feed: DeploymentFeed } | null = null;
let inflight: Promise<DeploymentFeed> | null = null;
const commitCache = new Map<string, CommitFacts>();
const gatesCache = new Map<number, { at: number; gates: DeploymentRunGates }>();

// A dedicated read-only token wins; the app's general GitHub token, then the
// anonymous rate, are fallbacks.
const githubToken = () =>
  process.env.DEPLOYMENTS_GITHUB_READ_TOKEN?.trim() ||
  process.env.GITHUB_TOKEN?.trim() ||
  null;

const github = () =>
  createGitHubReader({
    fetcher: (url, init) => fetch(url, init),
    token: githubToken(),
  });

/**
 * The deployment feed, at most one minute old. Concurrent viewers share one
 * in-flight build, so a burst of page loads costs one round of reads.
 */
export async function getDeploymentFeed(
  actor: string
): Promise<DeploymentFeed> {
  const now = Date.now();
  if (cached && now - cached.at < SNAPSHOT_TTL_MS) return cached.feed;
  if (inflight) return inflight;

  const coordinatorConfig = readCoordinatorConfig();
  const cloudflareConfig = readCloudflareConfig();
  inflight = buildDeploymentFeed({
    coordinator: coordinatorConfig
      ? createCoordinatorClient(coordinatorConfig, actor)
      : null,
    github: github(),
    cloudflare: cloudflareConfig
      ? createCloudflareReader(cloudflareConfig, (url, init) =>
          fetch(url, init)
        )
      : null,
    commitCache,
    now: Date.now,
  })
    .then((feed) => {
      cached = { at: Date.now(), feed };
      return feed;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function getDeploymentRunGates(
  runId: number
): Promise<DeploymentRunGates> {
  const now = Date.now();
  const hit = gatesCache.get(runId);
  if (hit && now - hit.at < GATES_TTL_MS) return hit.gates;
  const gates = await github().runGates(runId);
  if (gates.available) {
    gatesCache.delete(runId);
    gatesCache.set(runId, { at: now, gates });
    while (gatesCache.size > MAX_CACHED_GATES) {
      const oldest = gatesCache.keys().next().value;
      if (oldest === undefined) break;
      gatesCache.delete(oldest);
    }
  }
  return gates;
}

/** Test hook: forget every cached snapshot. */
export function resetDeploymentFeedCache() {
  cached = null;
  inflight = null;
  commitCache.clear();
  gatesCache.clear();
}
