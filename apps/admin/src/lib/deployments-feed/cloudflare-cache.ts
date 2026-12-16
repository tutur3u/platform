/**
 * Shared, budgeted Cloudflare reads for the deployment feed. One isolate
 * serves every viewer from the same per-Worker entries, so polling viewers do
 * not multiply API calls. A Worker with a recent or in-flight deployment is
 * "hot" and re-read every few seconds; every other Worker is re-read at most
 * every two minutes, which keeps a full sweep well inside Cloudflare's
 * 1,200 requests per five minutes. Versions are re-read only when a deployment
 * names a version the cache has not seen, or when the cold interval passes.
 */
import type {
  CloudflareDeploymentInput,
  CloudflareVersionInput,
} from './model';

export const SCRIPTS_TTL_MS = 60_000;
export const HOT_TTL_MS = 4_000;
export const COLD_TTL_MS = 120_000;
/** A Worker deployed this recently stays hot. */
export const HOT_WINDOW_MS = 15 * 60_000;
/** Versions are read only for Workers deployed within this window. */
export const VERSION_WINDOW_MS = 7 * 24 * 60 * 60_000;

export interface CloudflareSource {
  scripts(): Promise<string[] | null>;
  deployments(script: string): Promise<CloudflareDeploymentInput[] | null>;
  versions(script: string): Promise<CloudflareVersionInput[] | null>;
  errors(): string[];
}

type Entry<T> = { at: number; value: T };

export function createCloudflareCache(now: () => number = Date.now) {
  let scripts: Entry<string[]> | null = null;
  const deployments = new Map<string, Entry<CloudflareDeploymentInput[]>>();
  const versions = new Map<string, Entry<CloudflareVersionInput[]>>();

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
      return {
        async scripts() {
          const at = now();
          if (scripts && at - scripts.at < SCRIPTS_TTL_MS) return scripts.value;
          const value = await source.scripts();
          if (value) scripts = { at, value };
          return value ?? scripts?.value ?? null;
        },
        async deployments(script: string) {
          const at = now();
          const cached = deployments.get(script);
          const ttl = isHot(script, at, inflight(script))
            ? HOT_TTL_MS
            : COLD_TTL_MS;
          if (cached && at - cached.at < ttl) return cached.value;
          const value = await source.deployments(script);
          if (!value) return null;
          deployments.set(script, { at, value });
          return value;
        },
        async versions(script: string) {
          const at = now();
          const listed = deployments.get(script)?.value ?? [];
          const newest = listed[0]?.createdAt ?? 0;
          if (at - newest > VERSION_WINDOW_MS) return [];
          const cached = versions.get(script);
          const known = new Set(cached?.value.map((version) => version.id));
          const unseen = listed.some(
            (deployment) =>
              deployment.versionId !== null && !known.has(deployment.versionId)
          );
          const ttl = isHot(script, at, inflight(script))
            ? HOT_TTL_MS
            : COLD_TTL_MS;
          if (cached && !unseen && at - cached.at < ttl) return cached.value;
          const value = await source.versions(script);
          if (!value) return cached?.value ?? null;
          versions.set(script, { at, value });
          return value;
        },
        errors: () => source.errors(),
      };
    },
    clear() {
      scripts = null;
      deployments.clear();
      versions.clear();
    },
  };
}
