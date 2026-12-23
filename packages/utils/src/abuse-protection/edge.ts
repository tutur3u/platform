/**
 * Edge-compatible abuse protection utilities.
 *
 * Next.js proxy and edge callers share the selected proxy family store.
 */

import { isAbuseGuardFamilyAssigned } from '../abuse-guard/select';
import {
  getUpstashRestRedisClient,
  type UpstashRestRedisClient,
} from '../upstash-rest';
import { type ClientIpConfig, resolveClientIp } from './client-ip';
import { isCloudflareIp } from './cloudflare-ip-ranges';
import {
  ABUSE_THRESHOLDS,
  BLOCK_DURATIONS,
  REDIS_KEYS,
  WINDOW_MS,
} from './constants';
import type { BlockInfo } from './types';

let edgeRedisClient: UpstashRestRedisClient | null = null;
let edgeRedisInitialized = false;

export const EDGE_ABUSE_PROTECTION_CONTROLS_REDIS_KEY =
  'infrastructure:edge-abuse-protection-controls';

const EDGE_ABUSE_PROTECTION_CONTROLS_CACHE_TTL_MS = 5_000;

export interface EdgeAbuseProtectionControls {
  ipBlockingEnabled: boolean;
  rateLimitsEnabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface EdgeAbuseProtectionControlsPatch {
  ipBlockingEnabled?: boolean;
  rateLimitsEnabled?: boolean;
  updatedAt?: string;
  updatedBy?: string | null;
}

export const DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS: EdgeAbuseProtectionControls =
  {
    ipBlockingEnabled: true,
    rateLimitsEnabled: true,
    updatedAt: null,
    updatedBy: null,
  };

let edgeAbuseProtectionControlsCache: {
  expiresAt: number;
  value: EdgeAbuseProtectionControls;
} | null = null;

function parsePositiveIntEnv(name: string, fallback: number): number {
  const rawValue = process.env[name];
  if (!rawValue) {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export async function getEdgeRedisClient() {
  if (isAbuseGuardFamilyAssigned('proxy'))
    return getUpstashRestRedisClient({ family: 'proxy' });
  if (edgeRedisInitialized) return edgeRedisClient;

  try {
    edgeRedisClient = await getUpstashRestRedisClient();
    edgeRedisInitialized = edgeRedisClient !== null;
    return edgeRedisClient;
  } catch {
    return null;
  }
}

function normalizeEdgeAbuseProtectionControls(
  value: unknown
): EdgeAbuseProtectionControls {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS;
  }

  const record = parsed as Record<string, unknown>;
  return {
    ipBlockingEnabled:
      typeof record.ipBlockingEnabled === 'boolean'
        ? record.ipBlockingEnabled
        : DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS.ipBlockingEnabled,
    rateLimitsEnabled:
      typeof record.rateLimitsEnabled === 'boolean'
        ? record.rateLimitsEnabled
        : DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS.rateLimitsEnabled,
    updatedAt:
      typeof record.updatedAt === 'string' && record.updatedAt.trim()
        ? record.updatedAt
        : null,
    updatedBy:
      typeof record.updatedBy === 'string' && record.updatedBy.trim()
        ? record.updatedBy
        : null,
  };
}

export function clearEdgeAbuseProtectionControlsCache() {
  edgeAbuseProtectionControlsCache = null;
}

export async function readEdgeAbuseProtectionControls(options?: {
  allowCache?: boolean;
  /** Tried first when the switches are not cached; null when it cannot say. */
  readStored?: () => Promise<{ value: unknown } | null>;
}): Promise<EdgeAbuseProtectionControls> {
  const allowCache = options?.allowCache ?? true;
  const now = Date.now();

  if (
    allowCache &&
    edgeAbuseProtectionControlsCache &&
    edgeAbuseProtectionControlsCache.expiresAt > now
  ) {
    return edgeAbuseProtectionControlsCache.value;
  }

  try {
    const redis = await getEdgeRedisClient();
    if (!redis) {
      return DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS;
    }

    const early = await options?.readStored?.();
    const stored = early
      ? early.value
      : await redis.get<unknown>(EDGE_ABUSE_PROTECTION_CONTROLS_REDIS_KEY);
    const controls = normalizeEdgeAbuseProtectionControls(stored);
    edgeAbuseProtectionControlsCache = {
      expiresAt: now + EDGE_ABUSE_PROTECTION_CONTROLS_CACHE_TTL_MS,
      value: controls,
    };

    return controls;
  } catch {
    // Fail-open: keep the platform reachable when the controls store is down.
    return DEFAULT_EDGE_ABUSE_PROTECTION_CONTROLS;
  }
}

export async function writeEdgeAbuseProtectionControls(
  patch: EdgeAbuseProtectionControlsPatch
): Promise<EdgeAbuseProtectionControls> {
  const redis = await getEdgeRedisClient();
  if (!redis) {
    throw new Error('Edge abuse protection controls store is unavailable');
  }

  const current = await readEdgeAbuseProtectionControls({ allowCache: false });
  const next: EdgeAbuseProtectionControls = {
    ipBlockingEnabled: patch.ipBlockingEnabled ?? current.ipBlockingEnabled,
    rateLimitsEnabled: patch.rateLimitsEnabled ?? current.rateLimitsEnabled,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
    updatedBy: patch.updatedBy ?? null,
  };

  await redis.set(
    EDGE_ABUSE_PROTECTION_CONTROLS_REDIS_KEY,
    JSON.stringify(next)
  );
  edgeAbuseProtectionControlsCache = {
    expiresAt: Date.now() + EDGE_ABUSE_PROTECTION_CONTROLS_CACHE_TTL_MS,
    value: next,
  };

  return next;
}

/**
 * Check if an IP is blocked using the proxy family's edge cache.
 * Designed for Edge Runtime where speed > completeness.
 * The serverless layer provides full DB-backed check as backup.
 * Cloudflare addresses are shared by every visitor behind them and are never
 * blocked as a unit.
 *
 * `stored` is the stored block when the caller has just read it, `null` when
 * the store has none. When it is `undefined`, the block is looked up here.
 */
export async function isIPBlockedEdge(
  ipAddress: string,
  stored?: unknown
): Promise<BlockInfo | null> {
  if (ipAddress === 'unknown' || isCloudflareIp(ipAddress)) return null;
  try {
    const controls = await readEdgeAbuseProtectionControls();
    if (!controls.ipBlockingEnabled) return null;

    let cached = stored;
    if (cached === undefined) {
      const redis = await getEdgeRedisClient();
      if (!redis) return null;
      cached = await redis.get<string>(REDIS_KEYS.IP_BLOCKED(ipAddress));
    }
    if (!cached) return null;

    const blockInfo = typeof cached === 'string' ? JSON.parse(cached) : cached;
    if (new Date(blockInfo.expiresAt) <= new Date()) return null;

    return {
      id: blockInfo.id,
      blockLevel: blockInfo.level,
      reason: blockInfo.reason,
      expiresAt: new Date(blockInfo.expiresAt),
      blockedAt: new Date(blockInfo.blockedAt),
    };
  } catch {
    // Fail-open: if Redis is unavailable, allow request through
    return null;
  }
}

export async function blockIPEdge(
  ipAddress: string,
  reason: BlockInfo['reason']
): Promise<BlockInfo | null> {
  if (ipAddress === 'unknown' || isCloudflareIp(ipAddress)) return null;
  try {
    const controls = await readEdgeAbuseProtectionControls();
    if (!controls.ipBlockingEnabled) return null;

    const redis = await getEdgeRedisClient();
    if (!redis) return null;

    const currentLevel =
      (await redis.get<number>(REDIS_KEYS.IP_BLOCK_LEVEL(ipAddress))) || 0;
    const newLevel = Math.min(currentLevel + 1, 4) as 1 | 2 | 3 | 4;
    const blockDuration = BLOCK_DURATIONS[newLevel];
    const blockedAt = new Date();
    const expiresAt = new Date(blockedAt.getTime() + blockDuration * 1000);
    const blockInfo = {
      id: isAbuseGuardFamilyAssigned('proxy')
        ? `edge:${crypto.randomUUID()}`
        : `edge:${ipAddress}:${blockedAt.getTime()}`,
      blockLevel: newLevel,
      reason,
      blockedAt,
      expiresAt,
    } satisfies BlockInfo;

    await Promise.all([
      redis.set(
        REDIS_KEYS.IP_BLOCKED(ipAddress),
        JSON.stringify({
          id: blockInfo.id,
          level: blockInfo.blockLevel,
          reason: blockInfo.reason,
          expiresAt: blockInfo.expiresAt.toISOString(),
          blockedAt: blockInfo.blockedAt.toISOString(),
        }),
        { ex: blockDuration }
      ),
      redis.set(REDIS_KEYS.IP_BLOCK_LEVEL(ipAddress), newLevel, {
        ex: WINDOW_MS.TWENTY_FOUR_HOURS / 1000,
      }),
    ]);

    return blockInfo;
  } catch {
    return null;
  }
}

async function recordEdgeAbuseSignal(
  ipAddress: string,
  redisKey: string,
  {
    maxAttempts,
    windowMs,
  }: {
    maxAttempts: number;
    windowMs: number;
  }
): Promise<BlockInfo | null> {
  // A shared Cloudflare address never escalates toward a block.
  if (ipAddress === 'unknown' || isCloudflareIp(ipAddress)) return null;
  try {
    const redis = await getEdgeRedisClient();
    if (!redis) return null;

    const attempts = await redis.incr(redisKey);

    if (attempts === 1) {
      await redis.expire(redisKey, Math.ceil(windowMs / 1000));
    }

    if (attempts < maxAttempts) {
      return null;
    }

    return blockIPEdge(ipAddress, 'api_abuse');
  } catch {
    return null;
  }
}

export async function recordMalformedAuthCookieEdge(
  ipAddress: string
): Promise<BlockInfo | null> {
  return recordEdgeAbuseSignal(
    ipAddress,
    REDIS_KEYS.API_MALFORMED_AUTH_COOKIE(ipAddress),
    {
      maxAttempts: parsePositiveIntEnv(
        'EDGE_MALFORMED_AUTH_COOKIE_MAX',
        ABUSE_THRESHOLDS.MALFORMED_AUTH_COOKIE_MAX
      ),
      windowMs: parsePositiveIntEnv(
        'EDGE_MALFORMED_AUTH_COOKIE_WINDOW_MS',
        ABUSE_THRESHOLDS.MALFORMED_AUTH_COOKIE_WINDOW_MS
      ),
    }
  );
}

export async function recordSuspiciousApiRequestEdge(
  ipAddress: string
): Promise<BlockInfo | null> {
  return recordEdgeAbuseSignal(
    ipAddress,
    REDIS_KEYS.API_SUSPICIOUS(ipAddress),
    {
      maxAttempts: parsePositiveIntEnv(
        'EDGE_SUSPICIOUS_API_MAX',
        ABUSE_THRESHOLDS.SUSPICIOUS_API_MAX
      ),
      windowMs: parsePositiveIntEnv(
        'EDGE_SUSPICIOUS_API_WINDOW_MS',
        ABUSE_THRESHOLDS.SUSPICIOUS_API_WINDOW_MS
      ),
    }
  );
}

/**
 * Lightweight IP extraction for Edge Runtime and proxy middleware.
 * Reads only headers set by the configured trusted proxy (see `client-ip.ts`).
 */
export function extractIPFromRequest(
  headers: Headers,
  config?: ClientIpConfig
): string {
  return resolveClientIp(headers, config);
}

/** Event admission requires an authoritative answer from the proxy block store. */
export async function hasRequiredProxyIpBlock(subject: string) {
  const store = await getEdgeRedisClient();
  if (!store) throw new Error('Proxy block store unavailable');
  const cached = await store.get<{ expiresAt: string } | string>(
    REDIS_KEYS.IP_BLOCKED(subject)
  );
  if (cached == null) return false;
  const value = typeof cached === 'string' ? JSON.parse(cached) : cached;
  const expiresAt = Date.parse(value?.expiresAt);
  if (!Number.isFinite(expiresAt))
    throw new Error('Invalid proxy block record');
  return expiresAt > Date.now();
}
