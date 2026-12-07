import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import { getAppBasePath, SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';

/**
 * Client options for Calendar's guest API when Meet runs on the shared origin.
 *
 * Meet pages live at `tuturuuu.com/meet` (the legacy Meet host redirects
 * there). An unprefixed `/api/v1/.../guests` call would reach Web, whose
 * rewrite to Calendar loops back through the gateway; Calendar's own mount
 * (`/calendar/api/...`) reaches the Calendar Worker directly with the shared
 * session cookie. Elsewhere (tests, servers) the default routing applies.
 */
export function calendarGuestApiOptions(
  origin: string | undefined = globalThis.location?.origin
): InternalApiClientOptions | undefined {
  if (origin !== SHARED_APP_ORIGIN) return undefined;
  const basePath = getAppBasePath('calendar');
  if (!basePath) return undefined;
  return {
    appBaseResolver: (path: string) =>
      path.startsWith('/api/') ? `${basePath}${path}` : path,
  };
}
