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
import { createCloudflareCache } from './cloudflare-cache';
import { scriptBelongsTo } from './cloudflare-rows';
import { buildDeploymentFeed } from './feed';
import { createGitHubReader, type RawRun } from './github';
import type { CommitFacts } from './model';

/**
 * One snapshot per viewer serves this isolate for a few seconds, so a page
 * polling while a deployment is in flight sees it go live promptly. Provider
 * reads behind it are cached and budgeted per Worker (cloudflare-cache.ts).
 */
const SNAPSHOT_TTL_MS = 4_000;
/** Rows newer than this that are not confirmed live keep their Worker hot. */
const HOT_ROW_MS = 30 * 60_000;
const MAX_CACHED_ACTORS = 32;
/** Gates of a finished run never change; running ones refresh quickly. */
const GATES_TTL_MS = 30_000;
const MAX_CACHED_GATES = 200;
/**
 * Publish runs are shared by every viewer. With up to 16 workflows a read,
 * 15 s while a deployment is in flight and 60 s otherwise keeps the feed
 * near 64 GitHub requests a minute however many viewers poll.
 */
const RUNS_HOT_TTL_MS = 15_000;
const RUNS_TTL_MS = 60_000;
/** A failed GitHub read, or a commit GitHub does not know, waits this long. */
const GITHUB_BACKOFF_MS = 60_000;
const MAX_FAILED_COMMITS = 500;

let cacheEpoch = 0;
const snapshotCache = new Map<string, { at: number; feed: DeploymentFeed }>();
const inflight = new Map<string, Promise<DeploymentFeed>>();
const commitCache = new Map<string, CommitFacts>();
const gatesCache = new Map<number, { at: number; gates: DeploymentRunGates }>();
const runsCache = new Map<string, { at: number; runs: RawRun[] }>();
const runsInflight = new Map<string, Promise<RawRun[] | null>>();
const runsFailedAt = new Map<string, number>();
const commitInflight = new Map<string, Promise<CommitFacts | null>>();
const commitFailedAt = new Map<string, number>();
const cloudflareCache = createCloudflareCache();
/** Apps with a deployment in flight or not yet confirmed live. */
let hotApps = new Set<string>();

function rememberHotApps(feed: DeploymentFeed, now: number) {
  hotApps = new Set(
    feed.rows
      .filter(
        (row) =>
          row.status === 'queued' ||
          row.status === 'building' ||
          // A version held at stage for days must not keep polling hot.
          ((row.status === 'staged' ||
            (row.status === 'ready' && row.confirmedLiveAt === null)) &&
            now - row.createdAt <= HOT_ROW_MS)
      )
      .map((row) => row.app)
  );
}

const hotScript = (script: string) => {
  for (const app of hotApps) if (scriptBelongsTo(script, app)) return true;
  return false;
};

function pruneExpiredSnapshots(now: number) {
  for (const [key, entry] of snapshotCache) {
    if (now - entry.at >= SNAPSHOT_TTL_MS) {
      snapshotCache.delete(key);
    }
  }
}

// A dedicated read-only token wins, then the app's general GitHub token. With
// neither, the Worker makes no GitHub reads: commit facts come from the
// coordinator's commit index instead of the anonymous rate.
const githubToken = () =>
  process.env.DEPLOYMENTS_GITHUB_READ_TOKEN?.trim() ||
  process.env.GITHUB_TOKEN?.trim() ||
  null;

const github = () => {
  const token = githubToken();
  return token
    ? createGitHubReader({ fetcher: (url, init) => fetch(url, init), token })
    : null;
};

/** The feed's GitHub reader, with publish runs shared across viewers. */
const feedGitHub = () => {
  const reader = github();
  if (!reader) return null;
  return {
    commit(sha: string) {
      const now = Date.now();
      const failed = commitFailedAt.get(sha);
      if (failed !== undefined && now - failed < GITHUB_BACKOFF_MS)
        return Promise.resolve(null);
      const shared = commitInflight.get(sha);
      if (shared) return shared;
      const request = reader
        .commit(sha)
        .catch(() => null)
        .then((facts) => {
          if (facts) commitFailedAt.delete(sha);
          else {
            commitFailedAt.delete(sha);
            commitFailedAt.set(sha, Date.now());
            while (commitFailedAt.size > MAX_FAILED_COMMITS) {
              const oldest = commitFailedAt.keys().next().value;
              if (oldest === undefined) break;
              commitFailedAt.delete(oldest);
            }
          }
          return facts;
        })
        .finally(() => {
          if (commitInflight.get(sha) === request) commitInflight.delete(sha);
        });
      commitInflight.set(sha, request);
      return request;
    },
    workflowRuns(workflow: string, perPage: number) {
      const key = `${workflow}:${perPage}`;
      const now = Date.now();
      const hit = runsCache.get(key);
      const ttl = hotApps.size > 0 ? RUNS_HOT_TTL_MS : RUNS_TTL_MS;
      if (hit && now - hit.at < ttl) return Promise.resolve(hit.runs);
      const failed = runsFailedAt.get(key);
      if (failed !== undefined && now - failed < GITHUB_BACKOFF_MS)
        return Promise.resolve(null);
      const shared = runsInflight.get(key);
      if (shared) return shared;
      const request = reader
        .workflowRuns(workflow, perPage)
        .catch(() => null)
        .then((runs) => {
          if (runs) {
            runsFailedAt.delete(key);
            runsCache.set(key, { at: Date.now(), runs });
          } else runsFailedAt.set(key, Date.now());
          // A failed read reports the source as failing, not stale runs as ok.
          return runs;
        })
        .finally(() => {
          if (runsInflight.get(key) === request) runsInflight.delete(key);
        });
      runsInflight.set(key, request);
      return request;
    },
  };
};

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
    github: feedGitHub(),
    cloudflare: cloudflareConfig
      ? cloudflareCache.wrap(
          createCloudflareReader(cloudflareConfig, (url, init) =>
            fetch(url, init)
          ),
          hotScript
        )
      : null,
    commitCache,
    now: Date.now,
  })
    .then((feed) => {
      if (epoch === cacheEpoch) {
        const finishedAt = Date.now();
        rememberHotApps(feed, finishedAt);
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
  const reader = github();
  if (!reader) return { available: false };
  const gates = await reader.runGates(runId);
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
  runsCache.clear();
  runsInflight.clear();
  runsFailedAt.clear();
  commitInflight.clear();
  commitFailedAt.clear();
  cloudflareCache.clear();
  hotApps = new Set();
}
