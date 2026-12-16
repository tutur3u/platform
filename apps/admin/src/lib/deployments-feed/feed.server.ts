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

/** One snapshot per viewer serves this isolate for a minute. */
const SNAPSHOT_TTL_MS = 60_000;
const MAX_CACHED_ACTORS = 32;
/** Gates of a finished run never change; running ones refresh quickly. */
const GATES_TTL_MS = 30_000;
const MAX_CACHED_GATES = 200;

let cacheEpoch = 0;
const snapshotCache = new Map<string, { at: number; feed: DeploymentFeed }>();
const inflight = new Map<string, Promise<DeploymentFeed>>();
const commitCache = new Map<string, CommitFacts>();
const gatesCache = new Map<number, { at: number; gates: DeploymentRunGates }>();

function pruneExpiredSnapshots(now: number) {
  for (const [key, entry] of snapshotCache) {
    if (now - entry.at >= SNAPSHOT_TTL_MS) {
      snapshotCache.delete(key);
    }
  }
}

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
 * The deployment feed, at most one minute old, keyed per authenticated actor so
 * coordinator reads never share one viewer's actor identity with another.
 * Concurrent loads by the same viewer share one in-flight build.
 */
export async function getDeploymentFeed(
  actor: string
): Promise<DeploymentFeed> {
  const actorKey = actor.trim();
  if (!actorKey) {
    throw new Error('Deployment feed requires a non-empty actor');
  }

  const now = Date.now();
  const cached = snapshotCache.get(actorKey);
  if (cached) {
    if (now - cached.at < SNAPSHOT_TTL_MS) {
      snapshotCache.delete(actorKey);
      snapshotCache.set(actorKey, cached);
      return cached.feed;
    }
    snapshotCache.delete(actorKey);
  }

  const pending = inflight.get(actorKey);
  if (pending) return pending;

  const coordinatorConfig = readCoordinatorConfig();
  const cloudflareConfig = readCloudflareConfig();
  const epoch = cacheEpoch;
  const request = buildDeploymentFeed({
    coordinator: coordinatorConfig
      ? createCoordinatorClient(coordinatorConfig, actorKey)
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
      if (epoch === cacheEpoch) {
        const finishedAt = Date.now();
        pruneExpiredSnapshots(finishedAt);
        snapshotCache.delete(actorKey);
        snapshotCache.set(actorKey, { at: finishedAt, feed });
        while (snapshotCache.size > MAX_CACHED_ACTORS) {
          const oldest = snapshotCache.keys().next().value;
          if (oldest === undefined) break;
          snapshotCache.delete(oldest);
        }
      }
      return feed;
    })
    .finally(() => {
      if (inflight.get(actorKey) === request) {
        inflight.delete(actorKey);
      }
    });
  inflight.set(actorKey, request);
  return request;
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
  cacheEpoch += 1;
  snapshotCache.clear();
  inflight.clear();
  commitCache.clear();
  gatesCache.clear();
}
