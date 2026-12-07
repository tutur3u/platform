import { InternalApiError } from '@tuturuuu/internal-api';

/**
 * Refusal codes the token route returns, each with its own localized reason.
 * An uncoded 403 keeps the generic blocked message.
 */
const REFUSAL_KEYS = {
  MEET_EVENT_ROOM_SCENARIO_CONFLICT: 'startup_event_scenario_conflict',
  MEET_GUEST_REMOVED: 'startup_guest_removed',
  MEET_HOST_PLAN_REQUIRED: 'startup_host_plan',
  MEET_HOST_CANNOT_HOST: 'startup_host_unavailable',
  MEET_ACCESS_EXPIRED: 'startup_access_expired',
  MEET_WORKSPACE_DENIED: 'startup_workspace_denied',
  MEET_PARLEY_ACCESS_REQUIRED: 'startup_parley_required',
  MEET_OPEN_IN_PARLEY: 'startup_open_in_parley',
  MFA_REQUIRED: 'startup_mfa_required',
  access_denied: 'startup_event_denied',
} as const;

export type StartupErrorKey =
  | (typeof REFUSAL_KEYS)[keyof typeof REFUSAL_KEYS]
  | 'startup_sign_in'
  | 'startup_blocked'
  | 'startup_missing'
  | 'startup_unavailable';

export function startupErrorKey(error: unknown): StartupErrorKey {
  if (error instanceof InternalApiError) {
    const refusal =
      error.code && Object.hasOwn(REFUSAL_KEYS, error.code)
        ? REFUSAL_KEYS[error.code as keyof typeof REFUSAL_KEYS]
        : undefined;
    if (refusal) return refusal;
    if (error.status === 401) return 'startup_sign_in';
    if (error.status === 403) return 'startup_blocked';
    if (error.status === 404) return 'startup_missing';
  }
  return 'startup_unavailable';
}

/** Whether a manual refresh can change the outcome of this startup error. */
export function startupRefreshable(key: StartupErrorKey) {
  return (
    key === 'startup_blocked' ||
    key === 'startup_unavailable' ||
    key === 'startup_mfa_required'
  );
}

/** Never replay a switch-device command or an authorization failure. */
export function retryStartup(
  failures: number,
  error: unknown,
  switching: boolean
) {
  return (
    !switching &&
    failures < 2 &&
    (!(error instanceof InternalApiError) ||
      error.status >= 500 ||
      error.status === 429)
  );
}
