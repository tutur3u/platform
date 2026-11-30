/**
 * Board access for a workspace member holding `manage_projects`, for bulk
 * route fixtures that do not exercise the edit policy itself; that policy is
 * covered in route-edit-policy.test.ts.
 */
export async function resolveTaskBoardAccess({ wsId }: { wsId: string }) {
  return { access: { mode: 'member', permission: 'edit' }, wsId };
}
