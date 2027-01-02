import { isSystemWorkspace, type Workspace } from '../logic/workspace';
import { isRecord } from '../logic/shared/json';
import { RequestError, type WorkspaceRequests } from './workspace-requests';

export interface FinishedTasks {
  /** When each task was finished, in milliseconds. */
  readonly times: readonly number[];
  /** The server left some out, so nobody can count them. */
  readonly isPart: boolean;
}

/**
 * When the person's tasks were finished, and nothing else of them. The list of
 * completed tasks cannot tell: it comes in pages, by the time of creation.
 */
export async function readFinishedTasks(
  requests: WorkspaceRequests,
  workspace: Workspace,
  since: Date,
  signal: AbortSignal
): Promise<FinishedTasks> {
  const query = new URLSearchParams({
    wsId: workspace.id,
    isPersonal: String(workspace.personal && !isSystemWorkspace(workspace)),
    completedLimit: '0',
    finishedSince: since.toISOString(),
  });
  const { finished, totalFinishedTasks: total } = await requests.read(
    `/api/v1/users/me/tasks?${query.toString()}`,
    signal
  );
  if (!Array.isArray(finished) || typeof total !== 'number')
    throw new RequestError('malformed');
  const times = finished.map((row: unknown) =>
    isRecord(row) ? Date.parse(String(row.finished_at)) : Number.NaN
  );
  if (times.some(Number.isNaN)) throw new RequestError('malformed');
  return { times, isPart: total > times.length };
}
