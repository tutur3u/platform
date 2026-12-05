/**
 * Where `/research` lands: the last-used workspace if it still has Research,
 * then the first workspace the actor belongs to that has it, else nothing
 * (not-found). Candidates are bounded so a member of many workspaces costs at
 * most LANDING_CANDIDATE_LIMIT access checks.
 */
export const LANDING_CANDIDATE_LIMIT = 20;

export async function chooseLandingWorkspace({
  lastUsed,
  memberWorkspaceIds,
  isAllowed,
}: {
  lastUsed: string | null;
  memberWorkspaceIds: readonly string[];
  isAllowed: (workspaceId: string) => Promise<boolean>;
}): Promise<string | null> {
  const candidates = [
    ...new Set([lastUsed, ...memberWorkspaceIds].filter(Boolean)),
  ].slice(0, LANDING_CANDIDATE_LIMIT) as string[];
  for (const candidate of candidates) {
    const allowed = await isAllowed(candidate).catch(() => false);
    if (allowed === true) return candidate;
  }
  return null;
}

/** The last-used workspace cookie, scoped to the Research mount. */
export const LAST_WORKSPACE_COOKIE = 'research_last_ws';
const COOKIE_VALUE = /^[0-9a-f-]{36}$/iu;

/** Only a workspace id is accepted back from the cookie. */
export function parseLastWorkspace(value: string | undefined): string | null {
  return value && COOKIE_VALUE.test(value) ? value.toLowerCase() : null;
}

/** Workspace admins and settings managers may change project rules. */
export function canManageResearchSettings(
  hasPermission: (permission: 'admin' | 'manage_workspace_settings') => boolean
): boolean {
  return hasPermission('admin') || hasPermission('manage_workspace_settings');
}
