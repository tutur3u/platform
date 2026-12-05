import { isOneOriginNavigation } from '../../../packages/utils/src/one-origin-routing';

/**
 * Apps renamed into another product, mapped to that product's address on the
 * shared origin. Their legacy host keeps no mount of its own: Rewise is Mira,
 * which Web serves at `tuturuuu.com/mira`. The renamed app's Worker may be
 * retired, so these hosts are served without an `APP_<APP>` binding.
 */
export const RENAMED_APP_DESTINATIONS: ReadonlyMap<string, string> = new Map([
  ['rewise', '/mira'],
]);

/**
 * HSTS on responses the redirect Worker generates for a listed legacy host
 * (redirects, 410 and 503). Passthrough responses keep the app Worker's own
 * header. The value matches the apex and app Workers, so a navigation that
 * ends on a legacy-host redirect still refreshes the browser's HSTS pin.
 */
export const LEGACY_HOST_HSTS = 'max-age=63072000';

const NON_DEFAULT_LOCALE = /^\/(vi)(?=\/|$)/u;

function hasPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

interface RenamedAppTarget {
  /** Destination path on the shared origin, such as `/mira`. */
  destination: string;
  shared: string;
  binding: { fetch(request: Request): Promise<Response> } | null;
  machinePaths: readonly string[];
}

/**
 * A listed renamed app's legacy host. Page navigations answer `301` to the
 * new product's home (keeping a non-default locale prefix; the old path and
 * query have no equivalent there). Every other request, including machine
 * paths such as `/api`, `/verify-token` and `/auth`, reaches the old app
 * Worker while it is still bound and answers `410 Gone` once it is retired.
 */
export function handleRenamedAppRequest(
  request: Request,
  target: RenamedAppTarget
): Promise<Response> | Response {
  const url = new URL(request.url);
  const machine = target.machinePaths.some((prefix) =>
    hasPrefix(url.pathname, prefix)
  );
  if (!machine && isOneOriginNavigation(request)) {
    const locale = NON_DEFAULT_LOCALE.exec(url.pathname)?.[1];
    return new Response(null, {
      status: 301,
      headers: {
        Location: `https://${target.shared}${locale ? `/${locale}` : ''}${target.destination}`,
        'Cache-Control': 'no-store',
        'Strict-Transport-Security': LEGACY_HOST_HSTS,
        Vary: 'Accept, Sec-Fetch-Mode, Upgrade',
      },
    });
  }
  if (target.binding) return target.binding.fetch(request);
  return new Response('Gone', {
    status: 410,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain',
      'Strict-Transport-Security': LEGACY_HOST_HSTS,
    },
  });
}
