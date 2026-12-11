export const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

export function isRootWorkspaceTarget(workspace: string) {
  const target = workspace.trim().toLowerCase();
  return target === ROOT_WORKSPACE_ID || target === 'internal';
}
