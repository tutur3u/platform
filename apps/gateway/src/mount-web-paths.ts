/**
 * Web pages that live under a mounted app's base and stay with the web
 * families although the gateway lists `<base>/*`. An entry covers the path and
 * its subtree on segment boundaries; the mounted app never receives it.
 */
export const WEB_OWNED_MOUNT_SUBPATHS: readonly string[] = [
  // Publicly shared AI chat pages, linked from Web and Rewise.
  '/ai/chats',
  // Capability exchange and public Wiki reader share Web's cookie scope.
  '/wiki/p',
  '/wiki/s',
  '/wiki/lumen',
  '/wiki/tuturuuu',
];

const UNRESERVED = /^[A-Za-z0-9._~-]$/u;
const INVALID_SEGMENT = /[/\\;]|\p{Cc}|[. ]$/u;
const NESTED_ESCAPE = /%(?:[0-9a-f]{2}|u[0-9a-f]{4})/iu;

function decodeSegment(segment: string): string | null {
  for (const [escape] of segment.matchAll(/%[0-9a-f]{2}/giu)) {
    const byte = Number.parseInt(escape.slice(1), 16);
    if (UNRESERVED.test(String.fromCharCode(byte))) return null;
  }
  try {
    const decoded = decodeURIComponent(segment);
    const compatibilityForm = decoded.normalize('NFKC');
    return INVALID_SEGMENT.test(compatibilityForm) ||
      NESTED_ESCAPE.test(compatibilityForm)
      ? null
      : decoded;
  } catch {
    return null;
  }
}

/**
 * Validate an already admitted mount with Web carve-outs. Forward only paths
 * that both sides can use as received. A literal escaped percent is allowed
 * when it does not form another escape.
 */
export function matchMountWebPath(
  requestUrl: string,
  pathname: string,
  mount: string,
  subpaths = WEB_OWNED_MOUNT_SUBPATHS
): 'mount' | 'web' | 'invalid' {
  const prefix = `${mount}/`;
  const carveOuts = subpaths.filter((path) => path.startsWith(prefix));
  if (!carveOuts.length) return 'mount';

  // Request.url can still contain spelling that the URL parser removes.
  const serialized = /^https?:\/\/[^/?#\\]+(\/[^?#]*)?(?=[?#]|$)/iu.exec(
    requestUrl
  )?.[1];
  if (serialized !== pathname || pathname.includes('//')) return 'invalid';

  const rawSegments = pathname.slice(prefix.length).split('/');
  const segments: string[] = [];
  for (const segment of rawSegments) {
    const decoded = decodeSegment(segment);
    if (decoded === null) return 'invalid';
    segments.push(decoded);
  }

  for (const path of carveOuts) {
    const reserved = path.slice(prefix.length).split('/');
    let hasAlias = false;
    let matched = true;
    for (const [index, expected] of reserved.entries()) {
      const segment = segments[index] ?? '';
      // Static carve-out segments are ASCII. Fail closed at a potential
      // match so Unicode folding or normalization cannot choose an upstream.
      if (/\P{ASCII}/u.test(segment)) return 'invalid';
      const folded = segment.replace(/[A-Z]/gu, (letter) =>
        letter.toLowerCase()
      );
      if (folded !== expected) {
        matched = false;
        break;
      }
      hasAlias ||= rawSegments[index] !== expected;
    }
    if (matched) return hasAlias ? 'invalid' : 'web';
  }
  return 'mount';
}
