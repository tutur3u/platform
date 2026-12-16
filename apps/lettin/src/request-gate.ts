const PUBLIC_STATIC_FILES = new Set(['/robots.txt', '/sitemap.xml']);

function stripMountedLettinBase(pathname: string): string {
  if (pathname === '/lettin') return '/';
  if (pathname.startsWith('/lettin/')) return pathname.slice('/lettin'.length);
  return pathname;
}

/**
 * Lettin's own routing decides which paths can reach the application bridge.
 *
 * Every Lettin page and API segment is a locale, a fixed name, a workspace
 * handle (`[a-z0-9_-]`), a GUID, a creator handle (`[A-Za-z0-9_]`) or a
 * fixed enum value, so no Lettin-owned route contains a dot. Static assets
 * (`/assets/*`, `/_next/*`, `/robots.txt`, `/sitemap.xml`) and Start server
 * functions (`/_serverFn/*`) pass through to the bridge.
 *
 * `/api` and `/api/*` are exempt: unowned `/api` paths forward to Web, which
 * serves dotted routes (storage downloads, export assets, `widget.js`). Matching
 * is case-sensitive against the raw (undecoded) pathname, so `/API/x.php` or
 * `/%61pi/x.php` are not forwarded and stay fenced.
 *
 * Any other dotted path matches no route: scanner paths such as
 * `/getcfg.php`, `/index.php/x` or `/.env` answer 404 without entering the
 * bridge.
 */
export function isUnroutableLettinPath(url: URL): boolean {
  const path = stripMountedLettinBase(url.pathname);
  if (
    path === '/_next' ||
    path.startsWith('/_next/') ||
    path === '/assets' ||
    path.startsWith('/assets/') ||
    path === '/_serverFn' ||
    path.startsWith('/_serverFn/') ||
    path === '/api' ||
    path.startsWith('/api/') ||
    PUBLIC_STATIC_FILES.has(path)
  ) {
    return false;
  }
  try {
    return decodeURIComponent(path).includes('.');
  } catch {
    return true;
  }
}

/**
 * Workspace routes whose legitimate work can outlast the header backstop:
 * archive import and preview, Exocorpse import (media copied one by one),
 * archive export and media upload. They keep the runtime's own limits so a
 * long import is never cut off half-applied.
 */
const LONG_RUNNING_ROUTE =
  /^(?:\/lettin)?\/api\/v1\/workspaces\/[^/]+\/lettin\/(?:import|exocorpse|export|media)\/?$/u;

/** Header backstop for a Lettin request, or `null` for long-running routes. */
export function lettinHeadersTimeoutMs(url: URL): number | null {
  return LONG_RUNNING_ROUTE.test(url.pathname) ? null : 60_000;
}
