import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';

type Cluster = ProjectedPollAnalysis['data']['clusters'][number];
export type AnalysisFraming = 'correctness' | 'themes';
/** A group with its answers counted once; `ids` are the answers counted. */
export type AnalysisGroup = Cluster & { count: number; ids: string[] };

/**
 * Correctness verdicts only when some group was judged against an answer
 * key; the server sets every verdict to `other` for a question without one,
 * such as an opinion question, so those read as themes for everyone.
 */
export function analysisFraming(clusters: readonly Cluster[]): AnalysisFraming {
  return clusters.some(({ verdict }) => verdict !== 'other')
    ? 'correctness'
    : 'themes';
}

/**
 * How many answers the model read: the latest `sampledCount` when the server
 * sent it a sample, otherwise every answer counted. An analysis stored
 * without a sampled count covers every answer it counted.
 */
export function analysisSampled(
  analysis: Pick<ProjectedPollAnalysis, 'answerCount' | 'sampledCount'>
) {
  return Math.min(
    analysis.answerCount,
    analysis.sampledCount ?? analysis.answerCount
  );
}

/**
 * Groups with each answer the model read counted once, largest first, the
 * read answers no group holds (`unclassified`), and the answers outside the
 * sample the model read (`notInSample`). Groups, `unclassified` and
 * `notInSample` always add up to the analysed total. Hidden placeholder IDs
 * (counts only, for participants) count as listed; groups holding more
 * answers than were read are trimmed from the smallest groups.
 */
export function analysisBuckets(
  clusters: readonly Cluster[],
  analysed: number,
  sampled: number = analysed
): { groups: AnalysisGroup[]; unclassified: number; notInSample: number } {
  const total = Math.max(0, Math.trunc(analysed));
  const read = Math.min(total, Math.max(0, Math.trunc(sampled)));
  const seen = new Set<string>();
  const groups = clusters
    .toSorted((a, b) => b.responseIds.length - a.responseIds.length)
    .map((cluster) => {
      const ids = cluster.responseIds.filter((id) => {
        if (id && seen.has(id)) return false;
        if (id) seen.add(id);
        return true;
      });
      return { ...cluster, ids, count: ids.length };
    });
  let excess = groups.reduce((sum, group) => sum + group.count, 0) - read;
  for (let index = groups.length - 1; excess > 0 && index >= 0; index--) {
    const group = groups[index]!;
    const cut = Math.min(group.count, excess);
    group.count -= cut;
    group.ids = group.ids.slice(0, group.count);
    excess -= cut;
  }
  const classified = groups.reduce((sum, group) => sum + group.count, 0);
  return {
    groups: groups.filter((group) => group.count > 0),
    unclassified: read - classified,
    notInSample: total - read,
  };
}
