'use client';

import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  createMeetWorkspaceItem,
  getMeetWorkspaceItemContent,
  getMeetWorkspaceItemSharing,
  listMeetActivityInstances,
  type MeetWorkspaceItemCreateCommand,
  type MeetWorkspaceItemShareCommand,
  type MeetWorkspaceItemSharingState,
  updateMeetActivityInstances,
  updateMeetWorkspaceItemSharing,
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
  if (code === 'workspace_item_unavailable') return 'unavailable';
  if (code === 'workspace_item_forbidden' || status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  return 'failed';
}

/**
 * Whether a failed read says nothing about the item: no answer at all, a timeout,
 * a rate limit or a server error. Any other answer (signed out, refused, gone or
 * switched off) is the server's word on what this viewer may see.
 */
function isTransientFailure(error: unknown) {
  if (workspaceItemFailure(error) === 'unavailable') return false;
  const { status } = (error ?? {}) as { status?: number };
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  );
}

const instancesKey = (meetingId: string) => [
  'meet-workspace-item-instances',
  meetingId,
];
const contentKey = (meetingId: string, instanceId: string) => [
  'meet-workspace-item-content',
  meetingId,
  instanceId,
];
const sharingKey = (meetingId: string, instanceId: string) => [
  'meet-workspace-item-sharing',
  meetingId,
  instanceId,
];

/** A refused read is final until the viewer asks again; others retry once. */
const retryUnlessRefused = (count: number, error: unknown) => {
  const failure = workspaceItemFailure(error);
  return failure !== 'forbidden' && failure !== 'unavailable' && count < 1;
};

/**
 * The room's shared item as this viewer may see it. Cards are resolved per
 * viewer on every read, so the cache stays short and refetches on focus: a
 * viewer who loses access sees the generic card on the next read. A refusal is
 * kept as the latest answer, so it stands through later transient errors until
 * a read succeeds; a transient error alone keeps what is open.
 */
export function useSharedWorkspaceItem(meetingId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: instancesKey(meetingId),
    enabled,
    staleTime: 5_000,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      try {
        const list = await listMeetActivityInstances(
          meetingId,
          WORKSPACE_ITEM_ACTIVITY_KIND
        );
        return { list, refusal: null };
      } catch (error) {
        if (isTransientFailure(error)) throw error;
        return { list: null, refusal: workspaceItemFailure(error) };
      }
    },
  });
  const list = query.data?.list;
  const instances = (list?.instances ?? []) as WorkspaceItemInstance[];
  const active = list?.activeInstanceId
    ? (instances.find((item) => item.id === list.activeInstanceId) ?? null)
    : null;
  return {
    query,
    active,
    canManage: list?.canManage === true,
    failure: query.data
      ? query.data.refusal
      : query.isError
        ? workspaceItemFailure(query.error)
        : null,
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
    }: {
      adapter: WorkspaceItemAdapter;
      choice: WorkspaceItemChoice;
      wsId: string;
    }) => {
      const { instance } = await updateMeetActivityInstances(
        meetingId,
        workspaceItemLinkCommand(adapter, choice, wsId)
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
 * The apps the launcher offers: each app's first page is asked for once, and
 * an app the route answers with `workspace_item_unavailable` (switched off for
 * the meeting's workspace) moves to `unavailable` so the launcher can say why
 * its tab is missing. While probes are still pending, `pending` is true and
 * `available` stays empty so unavailable create actions and tabs never flash
 * and disappear.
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
  const pending = probes.some((probe) => probe?.isPending);
  const available: WorkspaceItemAdapter[] = [];
  const unavailable: WorkspaceItemAdapter[] = [];
  if (!pending) {
    adapters.forEach((adapter, index) => {
      const probe = probes[index];
      const off =
        probe?.isError && workspaceItemFailure(probe.error) === 'unavailable';
      (off ? unavailable : available).push(adapter);
    });
  }
  return { available, unavailable, pending };
}

/**
 * Creates a Doc, Slide deck or Sheet in the meeting's workspace. The server
 * links it and makes it the room's shared item in the same request.
 */
export function useCreateWorkspaceItem(meetingId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (command: MeetWorkspaceItemCreateCommand) =>
      createMeetWorkspaceItem(meetingId, command),
    onSettled: () =>
      client.invalidateQueries({ queryKey: instancesKey(meetingId) }),
  });
}

/**
 * The shared Doc, Slide deck or Sheet with this viewer's capabilities. Access
 * is checked on every read, and the bounded poll lets the stage notice a
 * newer revision saved by someone else while the page is visible.
 */
export function useWorkspaceItemContent(
  meetingId: string,
  instanceId: string,
  enabled: boolean
) {
  return useQuery({
    queryKey: contentKey(meetingId, instanceId),
    enabled,
    gcTime: 0,
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    retry: retryUnlessRefused,
    queryFn: ({ signal }) =>
      getMeetWorkspaceItemContent(meetingId, instanceId, undefined, signal),
  });
}

/** Who may open the shared item, for the share dialog. */
export function useWorkspaceItemSharing(
  meetingId: string,
  instanceId: string,
  enabled: boolean
) {
  return useQuery({
    queryKey: sharingKey(meetingId, instanceId),
    enabled,
    gcTime: 0,
    staleTime: 5_000,
    retry: retryUnlessRefused,
    queryFn: ({ signal }) =>
      getMeetWorkspaceItemSharing(meetingId, instanceId, undefined, signal),
  });
}

type ShareChange = MeetWorkspaceItemShareCommand extends infer Command
  ? Command extends MeetWorkspaceItemShareCommand
    ? Omit<Command, 'instanceId'>
    : never
  : never;

/**
 * Applies one explicit visibility or member change. The answer replaces the
 * cached sharing state, and the content is read again because its access
 * may have changed.
 */
export function useUpdateWorkspaceItemSharing(
  meetingId: string,
  instanceId: string
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: ShareChange) =>
      updateMeetWorkspaceItemSharing(meetingId, {
        ...change,
        instanceId,
      } as MeetWorkspaceItemShareCommand),
    onSuccess: (next: MeetWorkspaceItemSharingState) => {
      client.setQueryData(sharingKey(meetingId, instanceId), next);
      void client.invalidateQueries({
        queryKey: contentKey(meetingId, instanceId),
      });
    },
  });
}
