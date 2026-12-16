/**
 * Short-lived cookie that records the last workspace ID for which setup was
 * attempted. Fixed name so mount cookie isolation can scope it to
 * `Path=/workspace` on the shared apex without leaking across workspaces.
 */
export const WORKSPACE_SETUP_ATTEMPT_COOKIE_NAME = 'ws-setup-attempted';

export function hasWorkspaceSetupAttempt(
  cookieValue: string | undefined,
  wsId: string
) {
  return cookieValue === wsId;
}

/** Lifetime of the attempt cookie. Short so a genuine retry can happen later. */
export const WORKSPACE_SETUP_ATTEMPT_COOKIE_MAX_AGE = 60;
