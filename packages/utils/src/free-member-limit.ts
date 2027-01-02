/** Full members a workspace on the Free plan has room for. Guests are free. */
export const FREE_MEMBER_LIMIT = 50;

/**
 * Message of the database rule on `workspace_members` and error code of every
 * server answer about it.
 */
export const FREE_MEMBER_LIMIT_REACHED = 'FREE_MEMBER_LIMIT_REACHED';

/** Whether a failed request says that the workspace is full. */
export function isWorkspaceFullError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, errorCode } = error as { code?: unknown; errorCode?: unknown };
  return (
    code === FREE_MEMBER_LIMIT_REACHED ||
    errorCode === FREE_MEMBER_LIMIT_REACHED
  );
}
