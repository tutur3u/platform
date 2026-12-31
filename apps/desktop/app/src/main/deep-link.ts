import { isHidden } from '../shared/apps/native-availability.ts';
import { APP_ORIGIN, PROTOCOL_SCHEME } from './config.ts';
import { isMiraLink } from './own-links.ts';
import { fullyDecode, isCleanUrlText } from './url-text.ts';

const OPEN_PREFIX = `${PROTOCOL_SCHEME}://open`;
/** API routes act on a plain GET, and these pages can sign someone in. */
const CLOSED_SEGMENTS = new Set(['api', 'auth', 'verify-token']);
const UNSAFE_TEXT = /[\u0000-\u001F\u007F\\]/;

function isSafePath(rawPath: string): boolean {
  const path = fullyDecode(rawPath);
  if (path === null || UNSAFE_TEXT.test(path)) return false;
  if (!path.startsWith('/') || path.includes('//')) return false;
  // Any app or website can open a deep link, so links reach ordinary pages
  // only. The first three segments cover /api, /finance/api and
  // /en/finance/api.
  const segments = path.slice(1).toLowerCase().split('/');
  if (segments.some((segment) => segment === '.' || segment === '..'))
    return false;
  if (/^[a-z][a-z0-9+.-]*:/.test(segments[0] ?? '')) return false;
  return !segments.slice(0, 3).some((name) => CLOSED_SEGMENTS.has(name));
}

/** Rejects values a page could treat as an absolute redirect target. */
function isSafeSuffix(rawSuffix: string): boolean {
  const suffix = fullyDecode(rawSuffix.replaceAll('+', ' '));
  return (
    suffix !== null &&
    !UNSAFE_TEXT.test(suffix) &&
    !suffix.includes('//') &&
    !/\b(?:javascript|data|vbscript|file|blob):/i.test(suffix)
  );
}

/**
 * Resolves `com.tuturuuu.desktop.nightly://open/<path>` to a page on tuturuuu.com, or
 * null when the link is anything else.
 */
export function resolveOpenLink(raw: string): string | null {
  if (!isCleanUrlText(raw)) return null;
  if (raw.slice(0, OPEN_PREFIX.length).toLowerCase() !== OPEN_PREFIX)
    return null;
  const rest = raw.slice(OPEN_PREFIX.length);
  if (rest !== '' && !/^[/?#]/.test(rest)) return null;

  const suffixStart = rest.search(/[?#]/);
  const path = (suffixStart < 0 ? rest : rest.slice(0, suffixStart)) || '/';
  const suffix = suffixStart < 0 ? '' : rest.slice(suffixStart);
  if (!isSafePath(path) || !isSafeSuffix(suffix)) return null;

  const url = new URL(`${APP_ORIGIN}${path}${suffix}`);
  return url.origin === APP_ORIGIN ? url.href : null;
}

/** The first argument addressed to this app's protocol, if any. */
export function protocolUrlFromArgv(argv: readonly string[]): string | null {
  const prefix = `${PROTOCOL_SCHEME}://`;
  return argv.find((arg) => arg.toLowerCase().startsWith(prefix)) ?? null;
}

/** Validated first-party app links open a local destination, never a web sign-in. */
export function localDestination(
  address: string,
  hasLumen = true
): 'lumen' | 'apps' | null {
  const url = URL.parse(address);
  if (!url || url.origin !== APP_ORIGIN || url.username || url.password)
    return null;
  const path = url.pathname.replace(/^\/(?:en|vi)\//, '/');
  if (isHidden(path.split('/')[1] ?? '')) return 'apps';
  const isLumen = /^\/(?:lumen|research|desktop\/lab)\/?$/.test(path);
  return (isLumen || isMiraLink(address)) && hasLumen ? 'lumen' : null;
}
