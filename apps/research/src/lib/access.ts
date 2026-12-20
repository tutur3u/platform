import {
  resolveWorkspaceId,
  ROOT_WORKSPACE_ID,
} from '@tuturuuu/utils/constants';

/** Only verified staff in the root workspace can use Research. */
export type ResearchAccess =
  | { kind: 'signed-out' }
  | { kind: 'not-found' }
  | { kind: 'allowed'; userId: string; workspaceId: string };

export interface ResearchAccessDeps {
  /** The verified session actor, or null when signed out. */
  getUserId: () => Promise<string | null>;
  isStaff: () => boolean;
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
  const userId = await deps.getUserId().catch(() => null);
  if (!userId) return { kind: 'signed-out' };

  if (!deps.isStaff() || resolveWorkspaceId(wsId.trim()) !== ROOT_WORKSPACE_ID)
    return { kind: 'not-found' };

  const workspaceId = await deps
    .getMemberWorkspaceId(wsId, userId)
    .catch(() => null);
  if (workspaceId !== ROOT_WORKSPACE_ID) return { kind: 'not-found' };

  const enabled = await deps.isResearchEnabled(workspaceId).catch(() => false);
  if (enabled !== true) return { kind: 'not-found' };

  return { kind: 'allowed', userId, workspaceId };
}
