'use client';

import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  listMeetActivityInstances,
  updateMeetActivityInstances,
} from '@tuturuuu/internal-api/meet-call';
import {
  type WorkspaceItemAdapter,
  type WorkspaceItemChoice,
  workspaceItemLinkCommand,
} from './adapters';
import {
  WORKSPACE_ITEM_ACTIVITY_KIND,
  type WorkspaceItemInstance,
} from './types';

/** Why a Workspace request failed, as one message key per cause. */
export type WorkspaceItemFailure =
  | 'unavailable'
  | 'forbidden'
  | 'rate_limited'
  | 'failed';

export function workspaceItemFailure(error: unknown): WorkspaceItemFailure {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  if (code === 'workspace_item_unavailable' || status === 503)
    return 'unavailable';
  if (code === 'workspace_item_forbidden' || status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  return 'failed';
}

const instancesKey = (meetingId: string) => [
  'meet-workspace-item-instances',
  meetingId,
];

/**
 * The room's shared item as this viewer may see it. Cards are resolved per
 * viewer on every read, so the cache stays short and refetches on focus: a
 * viewer who loses access sees the generic card on the next read.
 */
export function useSharedWorkspaceItem(meetingId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: instancesKey(meetingId),
    enabled,
    staleTime: 5_000,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: 'always',
    queryFn: () =>
      listMeetActivityInstances(meetingId, WORKSPACE_ITEM_ACTIVITY_KIND),
  });
  const list = query.data;
  const instances = (list?.instances ?? []) as WorkspaceItemInstance[];
  const active = list?.activeInstanceId
    ? (instances.find((item) => item.id === list.activeInstanceId) ?? null)
    : null;
  return {
    query,
    active,
    canManage: list?.canManage === true,
    failure: query.isError ? workspaceItemFailure(query.error) : null,
  };
}

/** Links the chosen item to the meeting and makes it the shared one. */
export function useShareWorkspaceItem(meetingId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      adapter,
      choice,
      wsId,
      title,
    }: {
      adapter: WorkspaceItemAdapter;
      choice: WorkspaceItemChoice;
      wsId: string;
      title: string;
    }) => {
      const { instance } = await updateMeetActivityInstances(
        meetingId,
        workspaceItemLinkCommand(adapter, choice, wsId, title)
      );
      await updateMeetActivityInstances(meetingId, {
        action: 'switch',
        instanceId: instance.id,
      });
      return instance;
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: instancesKey(meetingId) }),
  });
}

/**
 * The apps the picker offers: each app's first page is asked for once, and an
 * app the route answers with `workspace_item_unavailable` (switched off for
 * the meeting's workspace) loses its tab. Apps still loading keep theirs.
 */
export function useAvailableWorkspaceItemAdapters(
  meetingId: string,
  adapters: readonly WorkspaceItemAdapter[]
) {
  const probes = useQueries({
    queries: adapters.map((adapter) => ({
      queryKey: ['meet-workspace-items-probe', meetingId, adapter.app],
      staleTime: 15_000,
      retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        adapter.list({ meetingId, q: '', signal }),
    })),
  });
  return adapters.filter((_, index) => {
    const probe = probes[index];
    return !(
      probe?.isError && workspaceItemFailure(probe.error) === 'unavailable'
    );
  });
}
