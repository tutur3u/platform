'use client';
import { useQuery } from '@tanstack/react-query';
import { readMeetRecordings } from '@tuturuuu/internal-api';
import { useState } from 'react';
import { retryRoomRead, roomReadRetryDelay } from './room-read-retry';

let views = 0;

/**
 * The meeting's recordings as read for one mounted view. Each view keys its
 * own query, so a request started under an earlier grant, even one still in
 * flight, never fills it, and the entry is dropped when the view unmounts.
 * Invalidating `['meet-recordings', meetingId]` still refreshes every view.
 */
export function useViewRecordings(
  meetingId: string,
  options: { enabled?: boolean; refetchInterval?: number } = {}
) {
  const [view] = useState(() => ++views);
  return useQuery({
    queryKey: ['meet-recordings', meetingId, 'view', view],
    queryFn: () => readMeetRecordings(meetingId),
    gcTime: 0,
    retry: retryRoomRead,
    retryDelay: roomReadRetryDelay,
    ...options,
  });
}
