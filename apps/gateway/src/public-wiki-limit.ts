import { isValidIpAddress } from '../../../packages/utils/src/abuse-protection/ip-address';
import { networkSubject } from '../../../packages/utils/src/network-subject';
import policy from './public-wiki-rate-config.json';

export const PUBLIC_WIKI_RATE_LIMIT = {
  namespace: policy.namespace_id,
  simple: {
    limit: policy.simple.limit,
    period: policy.simple.period as 10 | 60,
  },
} as const;

export interface PublicWikiRateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

function routedWikiPath(pathname: string) {
  // Classify ambiguous spellings conservatively. The actual dispatch still
  // validates and forwards the original path.
  let path = pathname;
  for (let pass = 0; pass < 4 && path.includes('%'); pass += 1) {
    const next = path.replace(/%([0-9a-f]{2})/giu, (escape, hex: string) => {
      const byte = Number.parseInt(hex, 16);
      return byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : escape;
    });
    if (next === path) break;
    path = next;
  }
  return path
    .replace(/[\\/]+/gu, '/')
    .replace(/^\/(?:en|vi)(?=\/)/iu, '')
    .toLowerCase();
}

export function isPublicWikiRead(pathname: string, mounted: boolean) {
  const path = routedWikiPath(pathname);
  if (path.startsWith('/api/v1/wiki')) return true;
  if (
    /^\/api\/v1\/workspaces\/[^/]+\/wiki\/spaces\/[^/]+\/assets(?:\/|$)/u.test(
      path
    )
  )
    return true;
  return !mounted && path.startsWith('/wiki');
}

function limitedResponse(status: 429 | 503) {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow, nosnippet',
      ...(status === 429 && {
        'Retry-After': String(PUBLIC_WIKI_RATE_LIMIT.simple.period),
      }),
    },
  });
}

export async function limitPublicWikiRequest(
  request: Request,
  limiter: PublicWikiRateLimiter | undefined
): Promise<Response | null> {
  const ip = request.headers.get('cf-connecting-ip');
  if (!limiter || !ip || !isValidIpAddress(ip)) return limitedResponse(503);
  try {
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(networkSubject(ip))
    );
    const key = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    const { success } = await limiter.limit({ key });
    return success ? null : limitedResponse(429);
  } catch {
    return limitedResponse(503);
  }
}
