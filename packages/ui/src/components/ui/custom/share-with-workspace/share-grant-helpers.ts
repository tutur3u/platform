import {
  RESOURCE_GRANT_ERROR_CODES,
  RESOURCE_GRANT_MAX_DAYS,
  type ResourceGrantErrorCode,
  type ResourceGrantsResponse,
  type ResourceGrantType,
} from '@tuturuuu/internal-api/resource-grants';

export interface ShareResource {
  resourceType: ResourceGrantType;
  resourceId: string;
}

const WORKSPACE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** True when the text has the shape of a workspace UUID. */
export function isWorkspaceId(value: string) {
  return WORKSPACE_ID_PATTERN.test(value.trim());
}

const DAY_MS = 86_400_000;

function startOfDay(date: Date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

/**
 * Selectable expiry days: today through the last day whose end still falls
 * inside the RESOURCE_GRANT_MAX_DAYS window measured from `now`.
 */
export function expiryDayBounds(now: Date = new Date()) {
  return {
    first: startOfDay(now),
    last: startOfDay(
      new Date(now.getTime() + (RESOURCE_GRANT_MAX_DAYS - 1) * DAY_MS)
    ),
  };
}

/** A grant ends at the close of the chosen local day. */
export function expiryIsoFromDay(day: Date | undefined) {
  if (!day) return null;
  const end = new Date(day);
  end.setHours(23, 59, 59, 999);
  return end.toISOString();
}

export function dayFromExpiryIso(expiresAt: string | null) {
  if (!expiresAt) return undefined;
  const at = new Date(expiresAt);
  return Number.isNaN(at.getTime()) ? undefined : startOfDay(at);
}

function readBodyCode(error: object): unknown {
  if ('code' in error && typeof error.code === 'string') return error.code;
  return undefined;
}

/** The contract error code carried by an internal API error, if any. */
export function resourceGrantErrorCode(
  error: unknown
): ResourceGrantErrorCode | null {
  if (!error || typeof error !== 'object') return null;
  const code = readBodyCode(error);
  return RESOURCE_GRANT_ERROR_CODES.includes(code as ResourceGrantErrorCode)
    ? (code as ResourceGrantErrorCode)
    : null;
}

export function errorStatus(error: unknown) {
  return error &&
    typeof error === 'object' &&
    'status' in error &&
    typeof error.status === 'number'
    ? error.status
    : null;
}

/** Mutually exclusive states of the grants list for one resource. */
export type ShareGrantsView =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  /** The route hides grants: feature flag off (404) or not a manager (403). */
  | { kind: 'hidden'; reason: 'disabled' | 'forbidden' }
  | {
      kind: 'ready';
      canManage: boolean;
      grants: ResourceGrantsResponse['data'];
    };

/**
 * `available: false` means the grants store is not ready yet. The list route
 * answers 404 while the feature flag is off and 403 with
 * RESOURCE_GRANT_FORBIDDEN to callers who cannot manage sharing; neither is a
 * failure worth an error message, and inline sections render nothing.
 */
export function shareGrantsView(query: {
  data: ResourceGrantsResponse | undefined;
  error: unknown;
  isPending: boolean;
}): ShareGrantsView {
  if (query.data) {
    if (!query.data.available) return { kind: 'unavailable' };
    return {
      kind: 'ready',
      canManage: query.data.canManage,
      grants: query.data.data,
    };
  }
  if (query.error) {
    const code = resourceGrantErrorCode(query.error);
    const status = errorStatus(query.error);
    if (code === 'RESOURCE_GRANTS_UNAVAILABLE') return { kind: 'unavailable' };
    if (code === 'RESOURCE_GRANT_FORBIDDEN' || status === 403)
      return { kind: 'hidden', reason: 'forbidden' };
    if (status === 404) return { kind: 'hidden', reason: 'disabled' };
    return { kind: 'error' };
  }
  return { kind: 'loading' };
}
