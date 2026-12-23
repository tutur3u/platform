const STORAGE_KEY = 'personal-workspace-collaboration-banner-dismissed';

/**
 * A personal workspace has one owner, so its id keeps two accounts on a shared
 * computer apart without storing who they are.
 */
const keyFor = (wsId: string) => `${STORAGE_KEY}:${wsId}`;

/** A browser that blocks storage shows the notice again on the next visit. */
export function isPersonalWorkspaceNoticeDismissed(wsId: string): boolean {
  try {
    return (
      localStorage.getItem(keyFor(wsId)) === 'true' ||
      // Closed before the key named the workspace.
      localStorage.getItem(STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

export function persistPersonalWorkspaceNoticeDismissal(wsId: string): void {
  try {
    localStorage.setItem(keyFor(wsId), 'true');
  } catch {
    // Storage is blocked or full. The notice still closes for this visit.
  }
}
