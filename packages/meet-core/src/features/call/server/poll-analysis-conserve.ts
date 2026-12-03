import type { PollAnalysis } from '@tuturuuu/realtime/meet/room-polls';

/**
 * Holds a model's analysis to the answers it was given: every group keeps
 * only known answer IDs, each answer sits in one group (its first), and a
 * question without an answer key gets theme groups, never correctness
 * verdicts. Answers left out of every group are counted as unclassified by
 * whoever renders the groups.
 */
export function conservePollAnalysis(
  data: PollAnalysis,
  answerIds: readonly string[],
  hasAnswerKey: boolean
): PollAnalysis {
  const known = new Set(answerIds);
  const placed = new Set<string>();
  const clusters = data.clusters.flatMap((cluster) => {
    const responseIds = cluster.responseIds.filter((id) => {
      if (!known.has(id) || placed.has(id)) return false;
      placed.add(id);
      return true;
    });
    if (!responseIds.length) return [];
    return [
      {
        ...cluster,
        responseIds,
        verdict: hasAnswerKey ? cluster.verdict : ('other' as const),
      },
    ];
  });
  return { ...data, clusters };
}
