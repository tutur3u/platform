import { useQuery } from '@tanstack/react-query';
import { researchKeys, useResearchPorts } from './provider';

/**
 * Facts and ideas waiting for a check, from the review queue: the one count
 * the project navigation, Home and Review all show. Null until it loads or
 * when it cannot be read.
 */
export function useReviewWaiting(projectId: string): number | null {
  const ports = useResearchPorts();
  const counts = useQuery({
    queryKey: researchKeys.reviewCounts(projectId),
    queryFn: () => ports.reviewQueue.counts({ projectId }),
  });
  return counts.data ? counts.data.facts + counts.data.ideas : null;
}
