import {
  ONE_ORIGIN_APP_BASE_PATHS,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import { getMountedAppVerifyTokenMatch } from '@tuturuuu/utils/internal-app-mounts';

const REGISTERED_MOUNTS: ReadonlySet<string> = new Set(
  Object.keys(ONE_ORIGIN_APP_BASE_PATHS)
);
const SIGN_IN_PATHS = new Set(['login', 'verify-token', 'api/auth/callback']);
const LOCALE_SEGMENTS = new Set(['en', 'vi']);
const UNSAFE_PATH_CHARACTER = /[\\\p{Cc}]/u;
const MAX_DECODE_DEPTH = 5;

/** The path with every percent-encoding layer removed, or null if malformed. */
function decodeFully(path: string) {
  let current = path;
  for (let depth = 0; depth < MAX_DECODE_DEPTH; depth += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) return current;
    current = decoded;
  }
  return null;
}

/** Whether an app-relative path stays in its app and is not a sign-in step. */
function isReturnablePath(path: string) {
  const decoded = decodeFully(path);
  if (
    !path.startsWith('/') ||
    !decoded?.startsWith('/') ||
    decoded.startsWith('//') ||
    UNSAFE_PATH_CHARACTER.test(decoded)
  )
    return false;

  const segments = decoded.split(/[/?#]/u).filter(Boolean);
  if (segments.includes('.') || segments.includes('..')) return false;
  if (LOCALE_SEGMENTS.has(segments[0] ?? '')) segments.shift();
  return !SIGN_IN_PATHS.has(segments.join('/'));
}

/** Whether a finished address is the app root or a page below it. */
function isInsideApp(target: URL, basePath: string) {
  return (
    target.origin === SHARED_APP_ORIGIN &&
    (target.pathname === basePath || target.pathname.startsWith(`${basePath}/`))
  );
}

/**
 * Where a sign-in returns for `https://tuturuuu.com/<base>/verify-token`, the
 * callback of an app registered on the shared origin. Its `nextUrl` is relative
 * to the app, so the base is put back whether or not the app is in the active
 * mount list. The return carries no token. A `nextUrl` that could leave the app
 * or restart sign-in returns to the app root. Any other URL gives null.
 */
export function getMountedAppReturnUrl(url: URL): string | null {
  if (url.origin !== SHARED_APP_ORIGIN) return null;
  const mount = getMountedAppVerifyTokenMatch(url.href, REGISTERED_MOUNTS);
  if (!mount) return null;

  const root = `${SHARED_APP_ORIGIN}${mount.basePath}`;
  const next = mount.nextUrl ?? '/';
  if (UNSAFE_PATH_CHARACTER.test(next)) return root;

  const suffixAt = next.search(/[?#]/u);
  const pathname = suffixAt < 0 ? next : next.slice(0, suffixAt);
  const suffix = suffixAt < 0 ? '' : next.slice(suffixAt);
  const hasBase =
    pathname === mount.basePath || pathname.startsWith(`${mount.basePath}/`);
  const path = hasBase
    ? pathname.slice(mount.basePath.length) || '/'
    : pathname;
  if (!isReturnablePath(path)) return root;

  const target = new URL(`${root}${path === '/' ? '' : path}${suffix}`);
  return isInsideApp(target, mount.basePath) ? target.href : root;
}
