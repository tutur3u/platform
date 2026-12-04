'use client';

import { useQuery } from '@tanstack/react-query';
import { getTutoringLearnerPreferences } from '@tuturuuu/internal-api/tutoring-learner-preferences';

export function tutoringLearnerPreferencesKey(wsId: string, userId: string) {
  return ['tutoring-learner-preferences', wsId, userId] as const;
}

/** A learner's tutoring preferences; disabled until a learner is chosen. */
export function useTutoringLearnerPreferences(
  wsId: string,
  userId: string | null | undefined
) {
  return useQuery({
    enabled: Boolean(userId),
    queryKey: tutoringLearnerPreferencesKey(wsId, userId ?? ''),
    queryFn: () => getTutoringLearnerPreferences(wsId, userId ?? ''),
    retry: false,
    staleTime: 60_000,
  });
}
