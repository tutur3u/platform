const STORAGE_KEY = 'personal-workspace-collaboration-banner-dismissed';

export function isPersonalWorkspaceNoticeDismissed(): boolean {
  return localStorage.getItem(STORAGE_KEY) === 'true';
}

export function persistPersonalWorkspaceNoticeDismissal(): void {
  localStorage.setItem(STORAGE_KEY, 'true');
}
