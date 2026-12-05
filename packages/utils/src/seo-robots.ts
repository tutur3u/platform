/**
 * Robots decisions shared by Next (`seo.ts` headers) and native Workers (the
 * start-bridge response policy). No imports: Workers and Node type stripping
 * load this module directly; the per-app data (`seo-policy.json`) is passed
 * in by the caller.
 */
export const PRIVATE_ROBOTS_HEADER = 'noindex, nofollow, nosnippet';

// These remain private even where a public dynamic slug pattern could match.
export const PRIVATE_PATH_PATTERN =
  '(?:api|auth|login|logout|signup|verify-token|auth-error|add-account|dashboard|onboarding|invite|shared|share|embed|orders|cart|checkout|account|no-access|access-denied|not-whitelisted|not-available|-)(?:/|$)';

export const SEO_LOCALE_PREFIX = '(?:(?:en|vi)/)?';

/** One app's entry in `seo-policy.json`. */
export interface AppSeoPolicy {
  origin: string;
  /**
   * The app's mount on `origin` (for example `/tools`) when the app is
   * canonical at `tuturuuu.com/<app>`. Public paths are relative to it, and a
   * URL outside the mount stays private.
   */
  basePath?: string;
  publicPaths: readonly string[];
  publicPatterns: readonly string[];
}

/** Apply the same public-path allowlist at an exact legacy origin's root. */
export function seoPolicyForLegacyOrigin(
  policy: AppSeoPolicy,
  url: URL,
  legacyOrigins: readonly string[]
): AppSeoPolicy {
  return legacyOrigins.includes(url.origin)
    ? { ...policy, origin: url.origin, basePath: undefined }
    : policy;
}

export function escapeSeoRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The path segments decoded once each, so the reserved check and the public
 * allowlist see the same names (`/%61uth` is `/auth`). `null` for a
 * malformed escape, an encoded separator (`%2F`, `%5C`) or a still-encoded
 * result (double encoding).
 */
function decodedSegments(pathname: string): string[] | null {
  const segments: string[] = [];
  for (const segment of pathname.replace(/^\//u, '').split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (/[/\\]|%[0-9a-f]{2}/iu.test(decoded)) return null;
    segments.push(decoded);
  }
  return segments;
}

/**
 * `X-Robots-Tag` for a request, or `null` when the URL may be indexed: only
 * the app's public allowlist, on its canonical origin, outside reserved
 * private paths, and never on a preview/staging (`noindex`) deployment. An
 * unknown app (no policy) stays private.
 */
export function robotsForUrl(
  policy: AppSeoPolicy | null | undefined,
  url: URL,
  options: { noindex?: boolean } = {}
): string | null {
  if (!policy || options.noindex) return PRIVATE_ROBOTS_HEADER;
  if (url.origin !== new URL(policy.origin).origin)
    return PRIVATE_ROBOTS_HEADER;
  let pathname = url.pathname;
  if (policy.basePath) {
    if (pathname === policy.basePath) pathname = '/';
    else if (pathname.startsWith(`${policy.basePath}/`))
      pathname = pathname.slice(policy.basePath.length);
    else return PRIVATE_ROBOTS_HEADER;
  }
  const patterns = [
    ...policy.publicPaths.map(escapeSeoRegex),
    ...policy.publicPatterns,
  ];
  if (patterns.length === 0) return PRIVATE_ROBOTS_HEADER;
  const segments = decodedSegments(pathname);
  // Malformed or ambiguous encodings never become indexable.
  if (!segments) return PRIVATE_ROBOTS_HEADER;
  const path = segments.join('/');
  // Reserved names match in any case, as Next's header sources do.
  if (
    new RegExp(`^${SEO_LOCALE_PREFIX}${PRIVATE_PATH_PATTERN}`, 'iu').test(path)
  )
    return PRIVATE_ROBOTS_HEADER;
  const isPublic = new RegExp(
    `^(?:(?:en|vi)(?:/|$))?(?:${patterns.join('|')})/?$`,
    'u'
  ).test(path);
  return isPublic ? null : PRIVATE_ROBOTS_HEADER;
}
