import 'server-only';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import {
  type FeedProgress,
  initialFeed,
  providerTimings,
  SCAN_BUDGET_MS,
} from './initial-feed';
import { isDegraded, retainFuller } from './snapshot';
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
// An older snapshot can seed the page but never satisfies an API refresh.
const PREVIEW_TTL_MS = 300_000;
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
/**
 * `at` is when the scan finished. `lendFrom` is when the last complete scan
 * finished; rows a partial scan missed may be borrowed only within five
 * minutes of it.
 */
const snapshotCache = new Map<
  string,
  { at: number; lendFrom: number | null; feed: DeploymentFeed }
>();
const inflight = new Map<string, Promise<DeploymentFeed>>();
const commitCache = new Map<string, CommitFacts>();
const gatesCache = new Map<number, { at: number; gates: DeploymentRunGates }>();
const runsCache = new Map<string, { at: number; runs: RawRun[] }>();
const runsInflight = new Map<string, Promise<RawRun[] | null>>();
const runsFailedAt = new Map<string, number>();
const commitInflight = new Map<string, Promise<CommitFacts | null>>();
const commitFailedAt = new Map<string, number>();
const cloudflareCache = createCloudflareCache(() => Date.now());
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
    if (now - entry.at >= PREVIEW_TTL_MS) {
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

const github = (timings = providerTimings()) => {
  const token = githubToken();
  return token
    ? createGitHubReader({ fetcher: timings.fetcher('github'), token })
    : null;
};

/** The feed's GitHub reader, with publish runs shared across viewers. */
const feedGitHub = (timings: ReturnType<typeof providerTimings>) => {
  const reader = github(timings);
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
  actor: string,
  options: { progress?: FeedProgress; budgetMs?: number } = {}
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
    if (now - cached.at >= PREVIEW_TTL_MS) snapshotCache.delete(actorKey);
  }

  const pending = inflight.get(actorKey);
  if (pending) return pending;

  const coordinatorConfig = readCoordinatorConfig();
  const cloudflareConfig = readCloudflareConfig();
  const epoch = cacheEpoch;
  // Only the page's background scan is bounded; an API refresh has a client
  // waiting for it and keeps the per-read timeouts.
  const timings = providerTimings(options.budgetMs);
  const previous =
    cached && now - cached.at < PREVIEW_TTL_MS ? cached : undefined;
  const lender =
    previous?.lendFrom != null && now - previous.lendFrom < PREVIEW_TTL_MS
      ? previous
      : undefined;
  const request = buildDeploymentFeed({
    progress: options.progress,
    coordinator: coordinatorConfig
      ? createCoordinatorClient(
          coordinatorConfig,
          actorKey,
          timings.fetcher('coordinator')
        )
      : null,
    github: feedGitHub(timings),
    cloudflare: cloudflareConfig
      ? cloudflareCache.wrap(
          createCloudflareReader(
            cloudflareConfig,
            timings.fetcher('cloudflare')
          ),
          hotScript
        )
      : null,
    commitCache,
    now: Date.now,
  })
    .then((result) => {
      const feed = retainFuller(lender?.feed, result);
      timings.record(feed);
      if (epoch === cacheEpoch) {
        const finishedAt = Date.now();
        const lendFrom = !isDegraded(result)
          ? finishedAt
          : (lender?.lendFrom ?? null);
        rememberHotApps(feed, finishedAt);
        pruneExpiredSnapshots(finishedAt);
        snapshotCache.delete(actorKey);
        snapshotCache.set(actorKey, { at: finishedAt, lendFrom, feed });
        while (snapshotCache.size > MAX_CACHED_ACTORS) {
          const oldest = snapshotCache.keys().next().value;
          if (oldest === undefined) break;
          snapshotCache.delete(oldest);
        }
      }
      return feed;
    })
    .catch((error: unknown) => {
      if (!previous?.feed.rows.length) throw error;
      const feed = { ...previous.feed, refreshFailed: true };
      timings.record(feed);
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

/**
 * The feed from Cloudflare and GitHub only. Reading an environment from the
 * coordinator also settles it: expired queue entries are cancelled and lapsed
 * publishes closed. A view that must change nothing uses this instead. The
 * catalog read has no such effect. Neither uses nor fills the snapshots.
 */
export async function getPassiveDeploymentFeed(actor: string): Promise<{
  feed: DeploymentFeed;
  /** Worker name to when it was really read; none without an answer. */
  evidence: ReadonlyMap<string, { at: number; failed: boolean }>;
  /** Whether the publish runs were read in full. */
  runsRead: boolean;
}> {
  const coordinatorConfig = readCoordinatorConfig();
  const cloudflareConfig = readCloudflareConfig();
  const timings = providerTimings();
  const client = coordinatorConfig
    ? createCoordinatorClient(
        coordinatorConfig,
        actor,
        timings.fetcher('coordinator')
      )
    : null;
  const cloudflare = cloudflareConfig
    ? cloudflareCache.wrap(
        createCloudflareReader(cloudflareConfig, timings.fetcher('cloudflare')),
        hotScript
      )
    : null;
  let catalogRead = false;
  const feed = await buildDeploymentFeed({
    coordinator: client && {
      projects: async () => {
        const projects = await client.projects();
        catalogRead = true;
        return projects;
      },
      environment: () => Promise.reject(new Error('PASSIVE_READ')),
    },
    github: feedGitHub(timings),
    cloudflare,
    commitCache,
    // Nothing here shows a commit, and without the catalog a Worker of
    // another repository could not be told apart.
    commits: false,
    now: Date.now,
  });
  const evidence = new Map<string, { at: number; failed: boolean }>();
  for (const { receipts } of feed.rows) {
    const script = receipts.cloudflareScript;
    const read = script ? cloudflare?.evidence(script) : null;
    if (script && read) evidence.set(script, read);
  }
  return {
    feed,
    evidence,
    runsRead: catalogRead && feed.sources.github === 'ok',
  };
}

/**
 * Call only after section authorization. Reuses the viewer's own snapshot, or
 * shows the first provider rows while the same bounded scan finishes.
 */
export async function getInitialFeed(actor: string) {
  const key = actor.trim();
  if (!key) return undefined;
  const cached = snapshotCache.get(key);
  const previous =
    cached && Date.now() - cached.at < PREVIEW_TTL_MS ? cached.feed : undefined;
  const waitUntil = maybeBridgeRequest()?.waitUntil;
  if (!waitUntil && !previous?.rows.length) return undefined;
  return initialFeed(
    previous,
    (progress) =>
      getDeploymentFeed(key, { progress, budgetMs: SCAN_BUDGET_MS }),
    (work) => waitUntil?.(work)
  ).catch(() => undefined);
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
