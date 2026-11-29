'use client';

import { useQuery } from '@tanstack/react-query';
import { getMeetingWorkspaceTier } from '@tuturuuu/internal-api';

export function useMeetingWorkspaceTier(meetingId: string) {
  return useQuery({
    queryKey: ['meet-workspace-tier', meetingId],
    queryFn: ({ signal }) => getMeetingWorkspaceTier(meetingId, signal),
    enabled: !!meetingId,
    staleTime: 60_000,
    retry: false,
  });
}
