import type { BlockInfo } from '@tuturuuu/utils/abuse-protection';
import { type NextRequest, NextResponse } from 'next/server';

export interface CacheConfig {
  /** Browser cache max-age in seconds. Only applied to 2xx GET responses. */
  maxAge: number;
  /** stale-while-revalidate window in seconds (optional). */
  swr?: number;
}

export function buildIpBlockResponse(blockInfo: BlockInfo) {
  const retryAfter = Math.max(
    1,
    Math.ceil((blockInfo.expiresAt.getTime() - Date.now()) / 1000)
  );

  return NextResponse.json(
    { error: 'Too Many Requests', message: 'Rate limit exceeded' },
    {
      status: 429,
      headers: { 'Retry-After': `${retryAfter}` },
    }
  );
}

/**
 * Refusal for a session the auth backend could not check. Clients sign users
 * out on 401, so an outage must not look like a refused credential.
 */
export function buildAuthUnavailableResponse() {
  return NextResponse.json(
    { error: 'Service Unavailable', message: 'Authentication unavailable' },
    { status: 503 }
  );
}

export function applyPrivateCacheControl(
  request: NextRequest,
  response: NextResponse,
  cache: CacheConfig | undefined
) {
  if (!cache || request.method !== 'GET') return;
  if (response.status < 200 || response.status >= 300) return;
  const swr =
    cache.swr === undefined ? '' : `, stale-while-revalidate=${cache.swr}`;
  response.headers.set(
    'Cache-Control',
    `private, max-age=${cache.maxAge}${swr}`
  );
}

export function applyAdaptiveRateLimitHeaders(
  response: NextResponse,
  headers: Record<string, string>
) {
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
}
