/**
 * Shared, budgeted Cloudflare reads for the deployment feed. One isolate
 * serves every viewer from the same per-Worker entries, and concurrent viewers
 * share each in-flight read, so polling viewers do not multiply API calls.
 *
 * - A Worker with an in-flight or recent deployment is "hot": its deployments
 *   are re-read every few seconds. Every other Worker is re-read at most every
 *   five minutes.
 * - Versions are re-read when the serving deployment names a version no
 *   earlier read was asked about, at most once per hot interval, or when the
 *   cold interval passes.
 * - A failed read is not retried for FAILURE_BACKOFF_MS; the last good value
 *   is served meanwhile.
 * - Every upstream read spends from one rolling budget well under Cloudflare's
 *   1,200 requests per five minutes. Cold refreshes stop first, leaving the
 *   reserve to hot Workers; an exhausted budget serves cached values.
 */
import type {
  CloudflareDeploymentInput,
  CloudflareVersionInput,
} from './model';

export const SCRIPTS_TTL_MS = 60_000;
export const HOT_TTL_MS = 5_000;
export const COLD_TTL_MS = 300_000;
export const FAILURE_BACKOFF_MS = 30_000;
/** A Worker deployed this recently stays hot. */
export const HOT_WINDOW_MS = 15 * 60_000;
/** Versions are read only for Workers deployed within this window. */
export const VERSION_WINDOW_MS = 7 * 24 * 60 * 60_000;
export const BUDGET_WINDOW_MS = 5 * 60_000;
/** Upstream reads per window, leaving Cloudflare headroom for other tools. */
export const READ_BUDGET = 900;
/** Reads only hot Workers may spend once the budget runs this low. */
export const HOT_RESERVE = 300;
/** Reads kept for discovering new Workers when hot polling is heavy. */
export const SCRIPTS_RESERVE = 10;

export interface CloudflareSource {
  scripts(): Promise<string[] | null>;
  deployments(script: string): Promise<CloudflareDeploymentInput[] | null>;
  versions(script: string): Promise<CloudflareVersionInput[] | null>;
  errors(): string[];
}

type Entry<T> = { at: number; value: T };
/** One answer: when its value was read, and whether it stands in for a newer one. */
type Answer<T> = Readonly<Entry<T> & { failed: boolean }>;

/** One cached value per key, with a shared in-flight read and a backoff. */
function slot<T>(now: () => number) {
  const entries = new Map<string, Entry<T>>();
  const failedAt = new Map<string, number>();
  const pending = new Map<string, Promise<Answer<T> | null>>();
  /** Keys with a refresh that failed or was denied, until one succeeds. */
  const unconfirmed = new Set<string>();
  return {
    get: (key: string) => entries.get(key),
    /** Reads unless fresh, backing off, or out of budget; never twice at once. */
    read(
      key: string,
      at: number,
      fresh: boolean,
      spend: () => boolean,
      load: () => Promise<T | null>
    ): Promise<Answer<T> | null> {
      const cached = entries.get(key);
      const fallback = () =>
        cached ? { ...cached, failed: unconfirmed.has(key) } : null;
      const shared = pending.get(key);
      if (shared) return shared;
      const failed = failedAt.get(key);
      if (
        fresh ||
        (failed !== undefined && at - failed < FAILURE_BACKOFF_MS) ||
        !spend()
      ) {
        // A longer TTL can make the value fresh again; that confirms nothing.
        if (!fresh) unconfirmed.add(key);
        return Promise.resolve(fallback());
      }
      const request: Promise<Answer<T> | null> = Promise.resolve()
        .then(load)
        .catch(() => null)
        .then((value) => {
          if (value === null) {
            failedAt.set(key, now());
            unconfirmed.add(key);
            return fallback();
          }
          failedAt.delete(key);
          unconfirmed.delete(key);
          // Stamped on arrival, so a slow read does not shorten its TTL.
          const entry = { at: now(), value };
          entries.set(key, entry);
          return { ...entry, failed: false };
        })
        .finally(() => {
          if (pending.get(key) === request) pending.delete(key);
        });
      pending.set(key, request);
      return request;
    },
    clear() {
      entries.clear();
      unconfirmed.clear();
      failedAt.clear();
      pending.clear();
    },
  };
}

export function createCloudflareCache(now: () => number = Date.now) {
  const scripts = slot<string[]>(now);
  const deployments = slot<CloudflareDeploymentInput[]>(now);
  const versions = slot<CloudflareVersionInput[]>(now);
  /** The serving version each Worker's last versions read was asked about. */
  const asked = new Map<string, string | null>();
  let spent: number[] = [];

  const spend = (tier: 'scripts' | 'hot' | 'cold') => () => {
    const at = now();
    spent = spent.filter((time) => at - time < BUDGET_WINDOW_MS);
    const limit =
      tier === 'scripts'
        ? READ_BUDGET
        : tier === 'hot'
          ? READ_BUDGET - SCRIPTS_RESERVE
          : READ_BUDGET - HOT_RESERVE;
    if (spent.length >= limit) return false;
    spent.push(at);
    return true;
  };

  const isHot = (script: string, at: number, inflight: boolean) => {
    if (inflight) return true;
    const newest = deployments.get(script)?.value[0]?.createdAt ?? 0;
    return at - newest <= HOT_WINDOW_MS;
  };

  return {
    /** Reads through the cache; `inflight(script)` marks Workers to refresh fast. */
    wrap(
      source: CloudflareSource,
      inflight: (script: string) => boolean = () => false
    ) {
      // What this caller was given. The shared entries move on while it waits.
      const served = new Map<string, Answer<CloudflareDeploymentInput[]>>();
      const named = new Map<string, boolean>();
      return {
        async scripts() {
          const at = now();
          const cached = scripts.get('');
          const answer = await scripts.read(
            '',
            at,
            !!cached && at - cached.at < SCRIPTS_TTL_MS,
            spend('scripts'),
            () => source.scripts()
          );
          return answer?.value ?? null;
        },
        async deployments(script: string) {
          const at = now();
          const cached = deployments.get(script);
          const hot = isHot(script, at, inflight(script));
          const answer = await deployments.read(
            script,
            at,
            !!cached && at - cached.at < (hot ? HOT_TTL_MS : COLD_TTL_MS),
            spend(hot ? 'hot' : 'cold'),
            () => source.deployments(script)
          );
          if (answer) served.set(script, answer);
          else served.delete(script);
          return answer?.value ?? null;
        },
        async versions(script: string) {
          const at = now();
          const serving = deployments.get(script)?.value[0];
          if (!serving || at - serving.createdAt > VERSION_WINDOW_MS) {
            named.set(script, true);
            return [];
          }
          const cached = versions.get(script);
          // Only the serving deployment's version can be new. Once a read was
          // asked about it, it never forces another read, even when that
          // version is older than the newest page.
          const unseen =
            serving.versionId !== null &&
            asked.get(script) !== serving.versionId;
          const hot = inflight(script);
          const age = cached ? at - cached.at : Number.POSITIVE_INFINITY;
          const fresh = unseen
            ? age < HOT_TTL_MS
            : age < (hot ? HOT_TTL_MS : COLD_TTL_MS);
          const answer = await versions.read(
            script,
            at,
            fresh,
            spend(hot || unseen ? 'hot' : 'cold'),
            async () => {
              const value = await source.versions(script);
              // Only a read that answered settles the question.
              if (value) asked.set(script, serving.versionId);
              return value;
            }
          );
          named.set(script, answer !== null && !answer.failed);
          return answer?.value ?? null;
        },
        errors: () => source.errors(),
        /**
         * When the deployments this caller was given were really read, and
         * whether an old value stood in for a read that failed or was denied.
         */
        evidence(script: string) {
          const answer = served.get(script);
          return answer
            ? { at: answer.at, failed: answer.failed || !named.get(script) }
            : null;
        },
      };
    },
    clear() {
      scripts.clear();
      deployments.clear();
      versions.clear();
      asked.clear();
      spent = [];
    },
  };
}
