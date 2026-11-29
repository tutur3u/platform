'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  archiveMeetEventRoom,
  createMeetEventRoom,
  deleteMeetEventRoom,
  getMeetEventRoom,
  listMeetEventRooms,
  type MeetEventRoom,
  type MeetEventRoomCreateInput,
  type MeetEventRoomUpdate,
  meetEventRoomErrorCode,
  updateMeetEventRoom,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';

export const EVENT_ROOMS_QUERY_KEY = ['admin', 'meet-event-rooms'] as const;

/** Why the API refused the caller, or null for any other failure. */
export function eventRoomAccessDenial(error: unknown) {
  if (!(error instanceof InternalApiError)) return null;
  if (meetEventRoomErrorCode(error) === 'mfa_required') return 'mfa' as const;
  if (error.status === 401 || error.status === 403) return 'denied' as const;
  return null;
}

function retryUnlessDenied(failureCount: number, error: unknown) {
  return (
    !eventRoomAccessDenial(error) &&
    !(error instanceof InternalApiError && error.status === 404) &&
    failureCount < 2
  );
}

/** Pages of 50 rooms, newest cursor last. */
export function useEventRooms() {
  return useInfiniteQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'list'],
    queryFn: ({ pageParam }) => listMeetEventRooms({ after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: retryUnlessDenied,
  });
}

export function useEventRoom(slug: string) {
  return useQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'room', slug],
    queryFn: () => getMeetEventRoom(slug),
    retry: retryUnlessDenied,
  });
}

function useStoreRoom() {
  const queryClient = useQueryClient();
  return ({ room }: { room: MeetEventRoom }) => {
    queryClient.setQueryData([...EVENT_ROOMS_QUERY_KEY, 'room', room.slug], {
      room,
    });
    return queryClient.invalidateQueries({
      queryKey: [...EVENT_ROOMS_QUERY_KEY, 'list'],
    });
  };
}

export function useCreateEventRoom() {
  const store = useStoreRoom();
  return useMutation({
    mutationFn: (input: MeetEventRoomCreateInput) => createMeetEventRoom(input),
    onSuccess: store,
  });
}

export function useUpdateEventRoom(slug: string) {
  const store = useStoreRoom();
  return useMutation({
    mutationFn: (patch: MeetEventRoomUpdate) =>
      updateMeetEventRoom(slug, patch),
    onSuccess: store,
  });
}

export function useArchiveEventRoom(slug: string) {
  const store = useStoreRoom();
  return useMutation({
    mutationFn: () => archiveMeetEventRoom(slug),
    onSuccess: store,
  });
}

export function useDeleteEventRoom(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteMeetEventRoom(slug),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: [...EVENT_ROOMS_QUERY_KEY, 'room', slug],
      });
      return queryClient.invalidateQueries({
        queryKey: [...EVENT_ROOMS_QUERY_KEY, 'list'],
      });
    },
  });
}

const MUTATION_MESSAGES = {
  room_archived: 'room_archived',
  feature_disabled: 'feature_disabled',
  mfa_required: 'mfa_required',
  forbidden: 'forbidden',
  unauthorized: 'forbidden',
  csrf_rejected: 'forbidden',
  rate_limited: 'rate_limited',
  not_found: 'not_found',
  invalid_input: 'invalid_input',
  payload_too_large: 'invalid_input',
} as const;

/**
 * Toast key under `meet-event-rooms.mutation_errors` for a failed mutation.
 * Field-level conflicts (`slug_taken`, `alias_conflict`, `alias_not_found`)
 * are handled by the form.
 */
export function eventRoomMutationMessage(error: unknown) {
  const code = meetEventRoomErrorCode(error);
  return (
    (code && MUTATION_MESSAGES[code as keyof typeof MUTATION_MESSAGES]) ||
    'failed'
  );
}
