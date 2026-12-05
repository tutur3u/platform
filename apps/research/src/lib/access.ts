/**
 * Who may open Research in a workspace. Research is staff and partner only:
 * a workspace opts in with the `research_app` feature flag, and everyone else
 * gets the same not-found as an unknown path, so the app's existence never
 * leaks. Framework-free: the server adapter injects identity, workspace
 * membership and the flag read.
 */
export type ResearchAccess =
  | { kind: 'signed-out' }
  | { kind: 'not-found' }
  | { kind: 'allowed'; userId: string; workspaceId: string };

export interface ResearchAccessDeps {
  /** The verified session actor, or null when signed out. */
  getUserId: () => Promise<string | null>;
  /** The workspace if the actor is a member of it, otherwise null. */
  getMemberWorkspaceId: (
    wsId: string,
    userId: string
  ) => Promise<string | null>;
  /** Whether `research_app` is on for the resolved workspace. */
  isResearchEnabled: (workspaceId: string) => Promise<boolean>;
}

export async function resolveResearchAccess(
  wsId: string,
  deps: ResearchAccessDeps
): Promise<ResearchAccess> {
  const userId = await deps.getUserId();
  if (!userId) return { kind: 'signed-out' };

  const workspaceId = await deps
    .getMemberWorkspaceId(wsId, userId)
    .catch(() => null);
  if (!workspaceId) return { kind: 'not-found' };

  const enabled = await deps.isResearchEnabled(workspaceId).catch(() => false);
  if (enabled !== true) return { kind: 'not-found' };

  return { kind: 'allowed', userId, workspaceId };
}
