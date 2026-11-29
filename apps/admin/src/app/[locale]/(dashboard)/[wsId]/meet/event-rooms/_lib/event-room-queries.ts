'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  createMeetEventRoom,
  deleteMeetEventRoom,
  getMeetEventRoom,
  listMeetEventRooms,
  type MeetEventRoom,
  type MeetEventRoomInput,
  type MeetEventRoomStatusFilter,
  searchMeetEventRoomHostCandidates,
  updateMeetEventRoom,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';

export const EVENT_ROOMS_QUERY_KEY = [
  'infrastructure',
  'meet-event-rooms',
] as const;

/** True when the API refused the caller (signed out or not a platform admin). */
export function isEventRoomAccessError(error: unknown) {
  return (
    error instanceof InternalApiError &&
    (error.status === 401 || error.status === 403)
  );
}

function retryUnlessDenied(failureCount: number, error: unknown) {
  return !isEventRoomAccessError(error) && failureCount < 2;
}

export function useEventRooms(params: {
  q: string;
  status: MeetEventRoomStatusFilter;
}) {
  return useQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'list', params],
    queryFn: () => listMeetEventRooms(params),
    placeholderData: (previous) => previous,
    retry: retryUnlessDenied,
  });
}

export function useEventRoom(id: string) {
  return useQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'room', id],
    queryFn: () => getMeetEventRoom(id),
    retry: retryUnlessDenied,
  });
}

export function useEventRoomHostSearch(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'host-candidates', query],
    queryFn: () => searchMeetEventRoomHostCandidates(query),
    enabled: query.length >= 2,
    staleTime: 30_000,
  });
}

function useInvalidateEventRooms() {
  const queryClient = useQueryClient();
  return (room?: MeetEventRoom) => {
    if (room)
      queryClient.setQueryData([...EVENT_ROOMS_QUERY_KEY, 'room', room.id], {
        room,
      });
    return queryClient.invalidateQueries({ queryKey: EVENT_ROOMS_QUERY_KEY });
  };
}

export function useSaveEventRoom(roomId?: string) {
  const invalidate = useInvalidateEventRooms();
  return useMutation({
    mutationFn: (input: MeetEventRoomInput) =>
      roomId ? updateMeetEventRoom(roomId, input) : createMeetEventRoom(input),
    onSuccess: ({ room }) => invalidate(room),
  });
}

export function useUpdateEventRoomState(roomId: string) {
  const invalidate = useInvalidateEventRooms();
  return useMutation({
    mutationFn: (patch: { archived?: boolean; joinsEnabled?: boolean }) =>
      updateMeetEventRoom(roomId, patch),
    onSuccess: ({ room }) => invalidate(room),
  });
}

export function useDeleteEventRoom(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteMeetEventRoom(roomId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: [...EVENT_ROOMS_QUERY_KEY, 'room', roomId],
      });
      return queryClient.invalidateQueries({
        queryKey: EVENT_ROOMS_QUERY_KEY,
      });
    },
  });
}

/** API error code when the slug is already taken (409). */
export function isSlugConflict(error: unknown) {
  return error instanceof InternalApiError && error.status === 409;
}
