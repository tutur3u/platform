import type {
  QaCleanupResult,
  QaUser,
  QaUsersAdminClient,
} from '../platform-qa-users';

export interface QaRunWorkspaceCleanup {
  runId: string;
  workspaceId: string;
  /** True only when the read-back after cleanup shows the workspace deleted. */
  deleted: boolean;
}

export interface QaCleanupReport extends QaCleanupResult {
  /**
   * True when every run workspace live before cleanup is confirmed deleted,
   * false when any is not, and null when no targeted run had a live workspace.
   */
  workspaceDeleted: boolean | null;
  runWorkspaces: QaRunWorkspaceCleanup[];
  /** Set when the pre-cleanup list failed; never carries the error text. */
  workspaceNote?: typeof PRE_CLEANUP_READBACK_FAILED;
}

export const PRE_CLEANUP_READBACK_FAILED = 'pre-cleanup read-back failed';

/**
 * Cleans up QA users and reads back each targeted run's workspace. The list
 * endpoint reports `runWorkspaceId` only until `qa_test_finish_workspace_delete`
 * has recorded that the workspace row is gone, so a workspace listed before
 * cleanup and absent from every row of its run afterwards is confirmed
 * deleted. A failed or empty read-back is reported as not deleted. A failed
 * pre-cleanup list never blocks cleanup; the workspace is then unknown (null).
 */
export async function cleanupQaRun(
  client: { qa: { users: Pick<QaUsersAdminClient, 'list' | 'cleanup'> } },
  runId: string | undefined
): Promise<{ before: QaUser[]; report: QaCleanupReport }> {
  const { users } = client.qa;
  const before: QaUser[] | null = await users
    .list({ ...(runId ? { runId } : {}), includeDeleted: true })
    .then((listed: { users: QaUser[] }) => listed.users)
    .catch(() => null);
  const result: QaCleanupResult = await users.cleanup(
    runId ? { runId } : { expired: true }
  );
  const targeted = new Set([
    ...result.deleted,
    ...result.pending,
    ...result.skipped,
  ]);
  if (!before) {
    const report: QaCleanupReport = {
      ...result,
      workspaceDeleted: null,
      runWorkspaces: [],
      workspaceNote: PRE_CLEANUP_READBACK_FAILED,
    };
    return { before: [], report };
  }
  const live = new Map<string, string>();
  for (const user of before) {
    if (runId ? user.runId !== runId : !targeted.has(user.userId)) continue;
    if (typeof user.runWorkspaceId === 'string')
      live.set(user.runId, user.runWorkspaceId);
  }
  const runWorkspaces: QaRunWorkspaceCleanup[] = [];
  for (const [run, workspaceId] of live) {
    const after = result.fenced ? [] : await readBack(users, run);
    const deleted =
      after.length > 0 && after.every((u) => u.runWorkspaceId === null);
    runWorkspaces.push({ runId: run, workspaceId, deleted });
  }
  const workspaceDeleted = runWorkspaces.length
    ? runWorkspaces.every((w) => w.deleted)
    : null;
  return { before, report: { ...result, workspaceDeleted, runWorkspaces } };
}

async function readBack(
  users: Pick<QaUsersAdminClient, 'list'>,
  runId: string
): Promise<QaUser[]> {
  try {
    const listed: { users: QaUser[] } = await users.list({
      runId,
      includeDeleted: true,
    });
    return listed.users.filter((user) => user.runId === runId);
  } catch {
    return [];
  }
}

export function describeRunWorkspace(report: QaCleanupReport) {
  if (report.workspaceNote) return report.workspaceNote;
  if (report.workspaceDeleted === null) return 'no run workspace';
  return report.workspaceDeleted
    ? 'run workspace deleted'
    : 'run workspace NOT confirmed deleted';
}
