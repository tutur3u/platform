// Mirrors apps/mobile/lib/data/models/workspace.dart and features/workspace/cubit/workspace_state.dart

export const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

export const WORKSPACE_TIERS = [
  'FREE',
  'PLUS',
  'PRO',
  'MAX',
  'ULTRA',
  'ENTERPRISE',
] as const;

export type WorkspaceTier = (typeof WORKSPACE_TIERS)[number];

export interface Workspace {
  readonly id: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
  readonly personal: boolean;
  readonly deleted: boolean;
  readonly tier: WorkspaceTier;
  readonly createdAt: Date | null;
}

export function normalizeWorkspaceTier(
  value: string | null | undefined
): WorkspaceTier {
  if (value === null || value === undefined) return 'FREE';
  switch (value.trim().toUpperCase()) {
    case 'PLUS':
      return 'PLUS';
    case 'PRO':
      return 'PRO';
    case 'MAX':
      return 'MAX';
    case 'ULTRA':
      return 'ULTRA';
    case 'ENTERPRISE':
      return 'ENTERPRISE';
    case 'FREE':
    default:
      return 'FREE';
  }
}

export function isSystemWorkspaceId(workspaceId: string): boolean {
  return workspaceId === ROOT_WORKSPACE_ID;
}

export function isSystemWorkspace(workspace: Workspace): boolean {
  return isSystemWorkspaceId(workspace.id);
}

export function getVisibleWorkspaces(
  workspaces: readonly Workspace[],
  hiddenWorkspaceIds: readonly string[]
): Workspace[] {
  const hidden = new Set(hiddenWorkspaceIds);
  return workspaces.filter(
    (workspace) => !workspace.deleted && !hidden.has(workspace.id)
  );
}

export function getHiddenWorkspaces(
  workspaces: readonly Workspace[],
  hiddenWorkspaceIds: readonly string[]
): Workspace[] {
  const hidden = new Set(hiddenWorkspaceIds);
  return workspaces.filter(
    (workspace) => !workspace.deleted && hidden.has(workspace.id)
  );
}
