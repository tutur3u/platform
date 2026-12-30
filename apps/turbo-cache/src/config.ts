// Runtime configuration for the self-hosted Turborepo remote cache.
//
// Every bound fails closed: a missing or malformed value selects the safe
// default, and operator overrides are clamped to hard ceilings so a typo can
// never remove the cost bound.

export interface R2ObjectLike {
  uploaded: Date;
  size: number;
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  body: ReadableStream;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | string,
    options?: {
      customMetadata?: Record<string, string>;
      httpMetadata?: { contentType?: string };
      onlyIf?: Headers;
    }
  ): Promise<R2ObjectLike | null>;
}

export interface RateLimiterLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface DurableObjectStubLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface Env {
  ARTIFACTS: R2BucketLike;
  BUDGET: DurableObjectNamespaceLike;
  REQUEST_LIMITER?: RateLimiterLike;
  TURBO_CACHE_MODE?: string;
  TURBO_CACHE_ADMIN_TOKEN_SHA256?: string;
  TURBO_CACHE_MACHINES?: string;
  TURBO_CACHE_MAX_ARTIFACT_BYTES?: string;
  TURBO_CACHE_TTL_DAYS?: string;
  TURBO_CACHE_DAILY_CLASS_A?: string;
  TURBO_CACHE_DAILY_CLASS_B?: string;
  TURBO_CACHE_DAILY_WRITE_BYTES?: string;
  TURBO_CACHE_MONTHLY_CLASS_A_FENCE?: string;
  TURBO_CACHE_WARN_CENTS?: string;
  TURBO_CACHE_STOP_CENTS?: string;
}

export type CacheMode = 'off' | 'read-only' | 'read-write';

export interface BudgetLimits {
  dailyClassA: number;
  dailyClassB: number;
  dailyWriteBytes: number;
  monthlyClassAFence: number;
}

export interface CacheConfig {
  mode: CacheMode;
  adminSha256: string | null;
  maxArtifactBytes: number;
  ttlMs: number;
  budget: BudgetLimits;
  warnCents: number;
  stopCents: number;
}

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const DAY_MS = 24 * 60 * 60 * 1000;

// [default, ceiling]. Ceilings are the documented worst-case cost envelope.
export const LIMITS = {
  maxArtifactBytes: [100 * MIB, 500 * MIB],
  ttlDays: [2, 7],
  dailyClassA: [100_000, 1_000_000],
  dailyClassB: [1_000_000, 10_000_000],
  dailyWriteBytes: [20 * GIB, 200 * GIB],
  monthlyClassAFence: [2_000_000, 10_000_000],
  // Raising either amount needs a code change, not a setting.
  warnCents: [1000, 1000],
  stopCents: [1500, 1500],
} as const;

const SHA256_HEX = /^[a-f0-9]{64}$/;

function boundedInteger(
  raw: string | undefined,
  [fallback, ceiling]: readonly [number, number]
) {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 1) return fallback;
  return Math.min(value, ceiling);
}

export function parseMode(raw: string | undefined): CacheMode {
  return raw === 'read-only' || raw === 'read-write' ? raw : 'off';
}

export function readConfig(env: Env): CacheConfig {
  const admin = env.TURBO_CACHE_ADMIN_TOKEN_SHA256?.trim().toLowerCase();
  return {
    mode: parseMode(env.TURBO_CACHE_MODE?.trim()),
    adminSha256: admin && SHA256_HEX.test(admin) ? admin : null,
    maxArtifactBytes: boundedInteger(
      env.TURBO_CACHE_MAX_ARTIFACT_BYTES,
      LIMITS.maxArtifactBytes
    ),
    warnCents: boundedInteger(env.TURBO_CACHE_WARN_CENTS, LIMITS.warnCents),
    stopCents: boundedInteger(env.TURBO_CACHE_STOP_CENTS, LIMITS.stopCents),
    ttlMs: boundedInteger(env.TURBO_CACHE_TTL_DAYS, LIMITS.ttlDays) * DAY_MS,
    budget: {
      dailyClassA: boundedInteger(
        env.TURBO_CACHE_DAILY_CLASS_A,
        LIMITS.dailyClassA
      ),
      dailyClassB: boundedInteger(
        env.TURBO_CACHE_DAILY_CLASS_B,
        LIMITS.dailyClassB
      ),
      dailyWriteBytes: boundedInteger(
        env.TURBO_CACHE_DAILY_WRITE_BYTES,
        LIMITS.dailyWriteBytes
      ),
      monthlyClassAFence: boundedInteger(
        env.TURBO_CACHE_MONTHLY_CLASS_A_FENCE,
        LIMITS.monthlyClassAFence
      ),
    },
  };
}
