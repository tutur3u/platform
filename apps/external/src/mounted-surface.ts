/**
 * What External serves on the shared apex (`tuturuuu.com/external`). It is an
 * allowlist: the storage demo (`/sdk`, `/api/storage/*`), the session demo
 * (`/supabase`) and anything added later stay on `external.tuturuuu.com`
 * until they are listed here. Paths are app-relative and already decoded.
 */
export const MOUNTED_PAGES: ReadonlySet<string> = new Set([
  '/',
  '/ai',
  '/masonry',
  '/types',
  '/ui',
]);

const MOUNTED_FILES: ReadonlySet<string> = new Set([
  '/api/build-info',
  '/favicon.ico',
]);

/** Framework prefixes: built assets and Start server functions. */
const MOUNTED_PREFIXES = ['/assets/', '/_serverFn/'];

/** The apex host External is mounted on, and its path there. */
export const MOUNT_HOST = 'tuturuuu.com';
export const MOUNT_BASE_PATH = '/external';

export function isMountedPage(path: string) {
  return MOUNTED_PAGES.has(
    path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
  );
}

export function isMountedPath(
  path: string,
  publicAssets: ReadonlySet<string> = new Set()
) {
  return (
    isMountedPage(path) ||
    MOUNTED_FILES.has(path) ||
    publicAssets.has(path) ||
    MOUNTED_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}
