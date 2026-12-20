/**
 * Shared strict machine-path prefixes that legacy subdomain and alias hosts
 * must never redirect. Imported by both the gateway redirect Worker and app
 * alias handlers so classification stays identical across layers.
 */
export const CANONICAL_MACHINE_PATH_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_fn',
  '/_serverFn',
  '/_next',
  '/_rum',
  '/auth',
  '/verify-token',
  '/apple-app-site-association',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/serwist',
  '/offline.html',
  '/site.webmanifest',
] as const;

/**
 * Every request header inspected by `isStrictDocumentNavigation`.
 * Two-response contract: strict hosts must emit this full set in `Vary` on
 * both redirect responses (alongside `Cache-Control: no-store`) and
 * pass-through responses returned by the app binding (merged
 * case-insensitively without dropping upstream tokens, preserving `Vary: *`),
 * so caches never mix a pass-through response with a document navigation
 * redirect on the same URL.
 */
export const STRICT_NAVIGATION_VARY = [
  'Accept',
  'Sec-Fetch-Mode',
  'Sec-Fetch-Dest',
  'Sec-Fetch-Site',
  'Sec-Fetch-User',
  'Purpose',
  'Sec-Purpose',
  'X-Purpose',
  'X-Moz',
  'X-Requested-With',
  'RSC',
  'Next-Action',
  'Next-Router-Prefetch',
  'Next-Router-State-Tree',
  'X-Middleware-Prefetch',
  'X-TSR-ServerFn',
  'X-Start-Server-Fn',
  'Upgrade',
] as const;

export const STRICT_NAVIGATION_VARY_HEADER = STRICT_NAVIGATION_VARY.join(', ');

/**
 * Merges `STRICT_NAVIGATION_VARY` into an existing `Vary` header value for
 * pass-through responses on strict hosts: preserves existing tokens in order,
 * de-duplicates case-insensitively, appends missing navigation tokens, and
 * keeps `Vary: *` unchanged.
 */
export function mergeStrictNavigationVary(existing: string | null): string {
  if (!existing || !existing.trim()) return STRICT_NAVIGATION_VARY_HEADER;
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of existing.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*') return '*';
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(token);
  }
  for (const token of STRICT_NAVIGATION_VARY) {
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(token);
  }
  return tokens.join(', ');
}

const RAW_AMBIGUOUS_PATH = /\\|\0|%2f|%5c|%00/iu;
const DECODED_AMBIGUOUS_PATH = /\\|\0|%[0-9a-f]{2}/iu;
const DOT_SEGMENT_PATH = /(?:^|\/)\.\.?(?:\/|$)/u;

export interface MachinePathClassification {
  machine: boolean;
  reason:
    | 'ambiguous-encoding'
    | 'invalid-encoding'
    | 'dot-segment'
    | 'prefix'
    | 'asset'
    | 'pattern'
    | 'document';
  normalizedPath: string | null;
}

export interface ClassifyMachinePathOptions {
  publicAssets?: ReadonlySet<string>;
  patterns?: readonly RegExp[];
  locales?: readonly string[];
}

function matchesMachineBoundary(candidate: string, target: string) {
  if (candidate === target) return true;
  if (!candidate.startsWith(target)) return false;
  const next = candidate[target.length];
  return next === '/' || next === '.';
}

/**
 * Shared strict machine-path classifier.
 *
 * - Decodes percent-encoding once; fails closed (treats as machine) on raw or
 *   decoded `%2f`, `%5c`, `%00`, `\`, double-encoded separators, invalid `%`,
 *   or decoded dot segments (`/.` / `/..`).
 * - Collapses repeated slashes FOR CLASSIFICATION ONLY (callers build redirect
 *   destinations from the original pathname).
 * - Matches case-insensitively on both the bare path and localized (`/en`, `/vi`)
 *   variants, where `/prefix`, `/prefix/`, and `/prefix.` are machine while
 *   `/prefixx` is not.
 */
export function classifyMachinePath(
  pathname: string,
  prefixes: readonly string[],
  options: ClassifyMachinePathOptions = {}
): MachinePathClassification {
  if (RAW_AMBIGUOUS_PATH.test(pathname)) {
    return {
      machine: true,
      reason: 'ambiguous-encoding',
      normalizedPath: null,
    };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { machine: true, reason: 'invalid-encoding', normalizedPath: null };
  }
  if (DECODED_AMBIGUOUS_PATH.test(decoded)) {
    return {
      machine: true,
      reason: 'ambiguous-encoding',
      normalizedPath: null,
    };
  }
  const collapsed = decoded.replace(/\/{2,}/gu, '/');
  if (DOT_SEGMENT_PATH.test(collapsed)) {
    return { machine: true, reason: 'dot-segment', normalizedPath: null };
  }
  const lower = collapsed.toLowerCase();
  const locales = options.locales ?? ['en', 'vi'];
  const localePattern =
    locales.length > 0
      ? new RegExp(
          `^/(?:${locales.map((l) => l.toLowerCase()).join('|')})(?=/|$)`,
          'u'
        )
      : null;
  const unlocalized = localePattern
    ? lower.replace(localePattern, '') || '/'
    : lower;
  const candidates = unlocalized === lower ? [lower] : [lower, unlocalized];

  for (const prefix of prefixes) {
    const target = prefix.toLowerCase();
    if (
      candidates.some((candidate) => matchesMachineBoundary(candidate, target))
    ) {
      return { machine: true, reason: 'prefix', normalizedPath: lower };
    }
  }
  if (options.publicAssets) {
    for (const asset of options.publicAssets) {
      const target = asset.toLowerCase();
      if (
        candidates.some((candidate) =>
          matchesMachineBoundary(candidate, target)
        )
      ) {
        return { machine: true, reason: 'asset', normalizedPath: lower };
      }
    }
  }
  if (options.patterns) {
    for (const pattern of options.patterns) {
      if (candidates.some((candidate) => pattern.test(candidate))) {
        return { machine: true, reason: 'pattern', normalizedPath: lower };
      }
    }
  }
  return { machine: false, reason: 'document', normalizedPath: lower };
}
