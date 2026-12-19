import { isolateMountedCookieHeader } from '@tuturuuu/start-bridge/mount-isolation';
import type {
  NextRequest,
  NextResponse,
} from '@tuturuuu/start-bridge/next/server';
import { LOCALE_COOKIE_NAME } from './constants/common';

export const STOREFRONT_PROXY_MOUNT_ISOLATION = {
  ownedCookies: [LOCALE_COOKIE_NAME],
} as const;

/** Strips foreign apex cookies from a mounted request before app/proxy code runs. */
export function isolateMountedRequestInPlace(request: NextRequest) {
  const isolated = isolateMountedCookieHeader(
    request.headers.get('cookie'),
    STOREFRONT_PROXY_MOUNT_ISOLATION
  );
  if (isolated === null) request.headers.delete('cookie');
  else request.headers.set('cookie', isolated);
  const kept = new Set(
    (isolated ?? '')
      .split(';')
      .map((part) => {
        const equals = part.indexOf('=');
        return equals < 0 ? '' : part.slice(0, equals).trim();
      })
      .filter(Boolean)
  );
  for (const cookie of request.cookies.getAll()) {
    if (!kept.has(cookie.name)) request.cookies.delete(cookie.name);
  }
}

/** Replaces the forwarded request headers carried through dispatchThroughProxy. */
export function applyForwardedRequestHeaders(
  response: NextResponse,
  headers: Headers
): NextResponse {
  for (const key of [...response.headers.keys()]) {
    if (
      key === 'x-middleware-override-headers' ||
      key.startsWith('x-middleware-request-')
    ) {
      response.headers.delete(key);
    }
  }
  const names: string[] = [];
  for (const [name, value] of headers) {
    const lower = name.toLowerCase();
    names.push(lower);
    response.headers.set(`x-middleware-request-${lower}`, value);
  }
  response.headers.set('x-middleware-override-headers', names.join(','));
  return response;
}

/**
 * Applies mounted header isolation on the outgoing proxy response:
 * - Inventory API requests never forward `Cookie` and only forward a
 *   proxy-minted `Authorization` header (never a client-supplied one).
 * - Other non-logout mounted requests forward only isolated cookies.
 */
export function applyMountedForwardPolicy(
  response: NextResponse,
  sourceHeaders: Headers,
  options: { isInventoryApi: boolean; hasMintedBearer: boolean }
): NextResponse {
  const forwarded = new Headers(sourceHeaders);
  if (options.isInventoryApi) {
    forwarded.delete('cookie');
    if (!options.hasMintedBearer) forwarded.delete('authorization');
  } else {
    const isolated = isolateMountedCookieHeader(
      forwarded.get('cookie'),
      STOREFRONT_PROXY_MOUNT_ISOLATION
    );
    if (isolated === null) forwarded.delete('cookie');
    else forwarded.set('cookie', isolated);
  }
  return applyForwardedRequestHeaders(response, forwarded);
}
