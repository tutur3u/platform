import { resolveOwnAppApiPath } from '@tuturuuu/internal-api/client';

const LETTIN_MEDIA_PATH = /^\/api\/v1\/lettin\/media\/[0-9a-f-]{36}$/;

/**
 * Resolves a stored Lettin artwork path (`/api/v1/lettin/media/<id>`) against
 * the active app mount (`/lettin/api/v1/lettin/media/<id>` on `tuturuuu.com/lettin`,
 * unchanged on `lettin.tuturuuu.com` or outside the Start bridge). External URLs
 * are returned unchanged.
 */
export function resolveLettinMediaUrl(value: string): string {
  return LETTIN_MEDIA_PATH.test(value)
    ? resolveOwnAppApiPath('lettin', value)
    : value;
}
