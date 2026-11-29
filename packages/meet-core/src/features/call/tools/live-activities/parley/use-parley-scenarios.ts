'use client';

import { useQuery } from '@tanstack/react-query';
import { listMeetParleyScenarios } from '@tuturuuu/internal-api/meet-call';

export const parleyScenariosKey = (meetingId: string) =>
  ['meet', 'parley-scenarios', meetingId] as const;

/**
 * The published scenarios a host may present. Only someone who runs room
 * activities enables it, so nobody else's session asks the server for them.
 */
export function useParleyScenarios(meetingId: string, enabled: boolean) {
  return useQuery({
    queryKey: parleyScenariosKey(meetingId),
    queryFn: () => listMeetParleyScenarios(meetingId),
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}
