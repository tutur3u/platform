import { mountedFetch } from '@/lib/mounted-api';

export function detectWorkspaceDuplicateUsers(wsId: string) {
  return mountedFetch(`/api/v1/workspaces/${wsId}/users/duplicates/detect`, {
    method: 'POST',
  });
}

export function mergeWorkspaceUsers(
  wsId: string,
  payload: { sourceId: string; targetId: string; startTableIndex: number }
) {
  return mountedFetch(`/api/v1/workspaces/${wsId}/users/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function bulkMergeWorkspaceUsers(
  wsId: string,
  merges: Array<{ sourceId: string; targetId: string }>
) {
  return mountedFetch(`/api/v1/workspaces/${wsId}/users/merge/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ merges }),
  });
}
